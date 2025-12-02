const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// Serve static files from the 'client' directory
app.use(express.static(path.join(__dirname, '../client')));

const clinets = new Map();

function broadcastUserList() {
  const list = Array.from(clinets.entries()).map(([id, info]) => ({
    id,
    name: info.name || null,
    publicEnc : info.publicEnc || null,
    privateSign : info.publicSign || null
  }));
  io.emit('userList', list);
}

io.on('connection', (socket) => {
  console.log('A user connected:', socket.id);
  clinets.set(socket.id, {name: null, publicEnc: null, publicSign: null});

  socket.emit('welcome', { id: socket.id });

  broadcastUserList();

  socket.on('setName', ({ publicEnc, publicSign }) => {
    const info = clinets.get(socket.id) || {};
    info.publicEnc = publicEnc;
    info.publicSign = publicSign;
    clinets.set(socket.id, info);
    broadcastUserList();
  });


  socket.on('disconnect', () => {
    console.log('A user disconnected:', socket.id);
    clinets.delete(socket.id);
  }); 
});

server.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
}); 