const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const WIN_SCORE = 15;
let waitingPlayer = null;
const games = {};

io.on('connection', (socket) => {
  socket.on('findMatch', () => {
    if (waitingPlayer && waitingPlayer.id !== socket.id) {
      const roomId = `room_${waitingPlayer.id}_${socket.id}`;
      socket.join(roomId);
      waitingPlayer.join(roomId);

      games[roomId] = {
        players: [waitingPlayer.id, socket.id],
        p1Y: 200,
        p2Y: 200,
        ball: { x: 400, y: 250, vx: 5, vy: 4 },
        scores: [0, 0]
      };

      io.to(waitingPlayer.id).emit('matchStart', { roomId, playerIndex: 0 });
      io.to(socket.id).emit('matchStart', { roomId, playerIndex: 1 });
      waitingPlayer = null;
    } else {
      waitingPlayer = socket;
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
    if (waitingPlayer && waitingPlayer.id === socket.id) waitingPlayer = null;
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
    g.ball.x += g.ball.vx;
    g.ball.y += g.ball.vy;

    // Rebote techo y suelo
    if (g.ball.y <= 10 || g.ball.y >= 490) {
      g.ball.vy *= -1;
      io.to(roomId).emit('sound', 'wall');
    }

    // Rebote pala izquierda
    if (g.ball.x <= 35 && g.ball.x >= 20 && g.ball.y >= g.p1Y && g.ball.y <= g.p1Y + 100) {
      g.ball.vx = Math.abs(g.ball.vx) * 1.05;
      const hitPos = (g.ball.y - (g.p1Y + 50)) / 50;
      g.ball.vy = hitPos * 6;
      io.to(roomId).emit('sound', 'paddle');
    }

    // Rebote pala derecha
    if (g.ball.x >= 765 && g.ball.x <= 780 && g.ball.y >= g.p2Y && g.ball.y <= g.p2Y + 100) {
      g.ball.vx = -Math.abs(g.ball.vx) * 1.05;
      const hitPos = (g.ball.y - (g.p2Y + 50)) / 50;
      g.ball.vy = hitPos * 6;
      io.to(roomId).emit('sound', 'paddle');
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

    // Comprobar victoria a 15 puntos
    if (g.scores[0] >= WIN_SCORE || g.scores[1] >= WIN_SCORE) {
      io.to(roomId).emit('gameOver', { scores: g.scores });
      delete games[roomId];
    } else {
      io.to(roomId).emit('state', g);
    }
  }
}, 1000 / 60);

function resetBall(game, dir) {
  game.ball = { x: 400, y: 250, vx: 5 * dir, vy: (Math.random() * 6) - 3 };
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Servidor activo en puerto ${PORT}`));
