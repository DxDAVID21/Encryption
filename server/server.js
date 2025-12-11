const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// Serve static files
app.use(express.static(path.join(__dirname, '../client')));

// Store connected users
const users = new Map();

// Broadcast user list
function broadcastUserList() {
    const userList = Array.from(users.entries()).map(([id, info]) => ({
        id,
        publicKey: info.publicKey
    }));
    io.emit('user-list', userList);
}

io.on('connection', (socket) => {
    console.log('🔗 User connected:', socket.id);
    
    users.set(socket.id, {
        publicKey: null,
        socket: socket
    });
    
    // Handle registration
    socket.on('register-user', (data) => {
        const user = users.get(socket.id);
        if (user) {
            user.publicKey = data.publicKey;
            users.set(socket.id, user);
            broadcastUserList();
        }
    });
    
    // Handle private messages
    socket.on('send-message', (data) => {
        const recipient = users.get(data.to);
        if (recipient && recipient.socket) {
            recipient.socket.emit('private-message', {
                from: socket.id,
                encrypted: data.encrypted,
                encryptedKey: data.encryptedKey
            });
        } else {
          console.warn(`[Server] Recipient ${data.to.substring(0, 4)} not found or not connected.`);
        }
    });
    
    // Handle session key exchange
    socket.on('send-session-key', (data) => {
        const recipient = users.get(data.to);
        if (recipient && recipient.socket) {
            recipient.socket.emit('session-key', {
                from: socket.id,
                key: data.key
            });
        }
    });
    
    // Get user's public key
    socket.on('get-public-key', (data, callback) => {
        const user = users.get(data.userId);
        if (user && user.publicKey) {
            callback(user.publicKey);
        } else {
            callback(null);
        }
    });
    
    // Handle disconnection
    socket.on('disconnect', () => {
        console.log('🔴 User disconnected:', socket.id);
        users.delete(socket.id);
        broadcastUserList();
    });
});

server.listen(PORT, () => {
    console.log(`🚀 Server running at http://localhost:${PORT}`);
    console.log(`💡 Open 2+ browser tabs to test the chat`);
});