const socket = io();

socket.on('welcome', ({ id }) => {
  console.log(`Connected to server with ID: ${id}`);
}); 