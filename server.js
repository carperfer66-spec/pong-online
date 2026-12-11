const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// Guardamos las salas de espera según el modo y los puntos elegidos
const waitingPlayers = {};
const games = {};

io.on('connection', (socket) => {
  // Ahora recibimos también "winScore" desde la pantalla del jugador
  socket.on('findMatch', ({ chaosMode, winScore }) => {
    const targetScore = Number(winScore) || 15; // Si no manda nada, serán 15 puntos
    const queueKey = `${chaosMode ? 'chaos' : 'normal'}_${targetScore}`;
    const waitingPlayer = waitingPlayers[queueKey];

    if (waitingPlayer && waitingPlayer.id !== socket.id) {
      const roomId = `room_${waitingPlayer.id}_${socket.id}`;
      socket.join(roomId);
      waitingPlayer.join(roomId);

      games[roomId] = {
        players: [waitingPlayer.id, socket.id],
        chaosMode: !!chaosMode,
        winScore: targetScore, // Guardamos los puntos de esta partida
        p1Y: 200,
        p2Y: 200,
        p1H: 100,
        p2H: 100,
        ball: { x: 400, y: 250, vx: 5, vy: 4 },
        scores: [ 0, 0 ],
        powerUp: { active: false, x: 400, y: 250, type: 'big', timer: 0 },
        lastHit: null
      };

      io.to(waitingPlayer.id).emit('matchStart', { roomId, playerIndex: 0, chaosMode, winScore: targetScore });
      io.to(socket.id).emit('matchStart', { roomId, playerIndex: 1, chaosMode, winScore: targetScore });

      delete waitingPlayers[queueKey];
    } else {
      waitingPlayers[queueKey] = socket;
      socket.emit('waiting');
    }
  });

  socket.on('move', ({ roomId, y }) => {
    const game = games[roomId];
    if (!game) return;
    if (game.players[0] === socket.id) game.p1Y = y;
    if (game.players[1] === socket.id) game.p2Y = y;
  });

  socket.on('disconnect', () => {
    // Si el jugador estaba esperando en alguna cola, lo sacamos
    for (const key in waitingPlayers) {
      if (waitingPlayers[key] && waitingPlayers[key].id === socket.id) {
        delete waitingPlayers[key];
      }
    }
    for (const roomId in games) {
      if (games[roomId].players.includes(socket.id)) {
        io.to(roomId).emit('opponentLeft');
        delete games[roomId];
      }
    }
  });
});

setInterval(() => {
  for (const roomId in games) {
    const g = games[roomId];

    const antesX = g.ball.x;
    const tamanoPelota = 10;

    g.ball.x += g.ball.vx;
    g.ball.y += g.ball.vy;

    // Lógica de Power-Ups en Modo Caos
    if (g.chaosMode) {
      g.powerUp.timer++;
      if (!g.powerUp.active && g.powerUp.timer > 300) {
        const types = ['big', 'small', 'fast'];
        g.powerUp = {
          active: true,
          x: 250 + Math.random() * 300,
          y: 80 + Math.random() * 340,
          type: types[Math.floor(Math.random() * types.length)],
          timer: 0
        };
      }
      if (g.powerUp.active) {
        const dist = Math.hypot(g.ball.x - g.powerUp.x, g.ball.y - g.powerUp.y);
        if (dist < 28) {
          g.powerUp.active = false;
          g.powerUp.timer = 0;
          io.to(roomId).emit('sound', 'powerup');
          if (g.powerUp.type === 'big') {
            if (g.lastHit === 0) g.p1H = 160;
            if (g.lastHit === 1) g.p2H = 160;
          } else if (g.powerUp.type === 'small') {
            if (g.lastHit === 0) g.p2H = 55;
            if (g.lastHit === 1) g.p1H = 55;
          } else if (g.powerUp.type === 'fast') {
            g.ball.vx *= 1.35;
          }
        }
      }
    }

    // Rebote techo y suelo
    if (g.ball.y <= tamanoPelota) {
      g.ball.y = tamanoPelota;
      g.ball.vy = Math.abs(g.ball.vy);
      io.to(roomId).emit('sound', 'wall');
    } else if (g.ball.y >= 500 - tamanoPelota) {
      g.ball.y = 500 - tamanoPelota;
      g.ball.vy = -Math.abs(g.ball.vy);
      io.to(roomId).emit('sound', 'wall');
    }

    // Rebote pala izquierda
    if (g.ball.vx < 0 && antesX - tamanoPelota >= 35 && g.ball.x - tamanoPelota <= 35) {
      if (g.ball.y + tamanoPelota >= g.p1Y && g.ball.y - tamanoPelota <= g.p1Y + g.p1H) {
        g.ball.x = 35 + tamanoPelota;
        g.ball.vx = Math.min(Math.abs(g.ball.vx) * 1.05, 22);
        const hitPos = (g.ball.y - (g.p1Y + g.p1H / 2)) / (g.p1H / 2);
        g.ball.vy = hitPos * 6;
        g.lastHit = 0;
        io.to(roomId).emit('sound', 'paddle');
      }
    }

    // Rebote pala derecha
    if (g.ball.vx > 0 && antesX + tamanoPelota <= 765 && g.ball.x + tamanoPelota >= 765) {
      if (g.ball.y + tamanoPelota >= g.p2Y && g.ball.y - tamanoPelota <= g.p2Y + g.p2H) {
        g.ball.x = 765 - tamanoPelota;
        g.ball.vx = -Math.min(Math.abs(g.ball.vx) * 1.05, 22);
        const hitPos = (g.ball.y - (g.p2Y + g.p2H / 2)) / (g.p2H / 2);
        g.ball.vy = hitPos * 6;
        g.lastHit = 1;
        io.to(roomId).emit('sound', 'paddle');
      }
    }

    // Goles
    if (g.ball.x < 0) {
      g.scores[1]++;
      io.to(roomId).emit('sound', 'score');
      resetBall(g, 1);
    } else if (g.ball.x > 800) {
      g.scores[0]++;
      io.to(roomId).emit('sound', 'score');
      resetBall(g, -1);
    }

    // Comprobamos si alguien llegó a los puntos elegidos para esta partida
    if (g.scores[0] >= g.winScore || g.scores[1] >= g.winScore) {
      io.to(roomId).emit('gameOver', { scores: g.scores });
      delete games[roomId];
    } else {
      io.to(roomId).emit('state', g);
    }
  }
}, 1000 / 60);

function resetBall(game, dir) {
  game.p1H = 100;
  game.p2H = 100;
  game.ball = { x: 400, y: 250, vx: 5 * dir, vy: (Math.random() * 6) - 3 };
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Servidor activo en puerto ${PORT}`));
