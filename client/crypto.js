// Secure Chat
let myKeys = null;
let socket = null;
let mySocketId = null;
let currentRecipient = null;

// Initialize when page loads
window.addEventListener('DOMContentLoaded', async () => {
  console.log("🚀 Starting secure chat...");
    
  try {
    // Generate RSA keys (1024-bit)
    const encryptor = new JSEncrypt({ default_key_size: 1024 }); 
    myKeys = {
      publicKey: encryptor.getPublicKey(),
      privateKey: encryptor.getPrivateKey()
    };
    console.log("✅ RSA Keys generated");
        
    setupWebSocket();
    setupEventListeners();
        
  } catch (error) {
    console.error("❌ Failed to initialize:", error);
  }
});

// --- CORE FUNCTIONS: CRYPTO PRIMITIVES ---

// Función para generar clave AES/IV (por mensaje)
function generateAesKey() {
  // Clave de 256 bits (32 bytes) y IV de 128 bits (16 bytes)
  return {
    key: CryptoJS.lib.WordArray.random(32), 
    iv: CryptoJS.lib.WordArray.random(16)  
  };
}

// Función para Firmar (RSA) y Encriptar (AES) el mensaje
function encryptMessage(message, sessionKey) {
  try {
    // 1. FIRMAR EL MENSAJE con la clave privada propia (RSA)
    const signer = new JSEncrypt();
    signer.setPrivateKey(myKeys.privateKey);
    const signature = signer.sign(message, CryptoJS.SHA256, "sha256"); 
    // 2. CREAR PAYLOAD JSON
    const payloadObject = {
      message: message, 
      signature: signature 
    };
    const payloadJsonString = JSON.stringify(payloadObject);

    // 3. ENCRIPTAR EL PAYLOAD con la clave de sesión (AES)
    const encrypted = CryptoJS.AES.encrypt(
      payloadJsonString,
      sessionKey.key,
      { iv: sessionKey.iv }
    ).toString();
        
    return encrypted; 
  } catch (error) {
      console.error("❌ Encryption/Signing error:", error);
      throw new Error("Failed to sign or encrypt message.");
  }
}

// Función para Desencriptar (AES) y Verificar Firma (RSA)
function decryptMessage(encryptedData, sessionKey, senderPublicKey) {
  let payload = null;
  let signatureIsValid = false;

  try {
    // 1. DESENCRIPTAR EL PAYLOAD con la clave de sesión (AES)
    const decrypted = CryptoJS.AES.decrypt(
      encryptedData,
      sessionKey.key,
      { iv: sessionKey.iv }
    );
        
    const decryptedText = decrypted.toString(CryptoJS.enc.Utf8);
    if (!decryptedText) {
      throw new Error("Empty decryption result (AES failure)");
    }
        
    payload = JSON.parse(decryptedText);

    // 2. VERIFICAR LA FIRMA con la clave pública del remitente (RSA)
    const verifier = new JSEncrypt();
    verifier.setPublicKey(senderPublicKey);
        
    signatureIsValid = verifier.verify(payload.message, payload.signature, CryptoJS.SHA256);
        
    // 3. RETORNAR RESULTADO
    return {
      message: payload.message,
      signatureIsValid: signatureIsValid
    };

  } catch (error) {
    console.error("❌ Decryption/Verification error:", error);
    // Retorna un error para que el receptor pueda mostrar que el mensaje falló
    return {
      message: "ERROR: Could not decrypt or verify message.",
      signatureIsValid: false
    };
  }
}


// --- WEB SOCKET AND MAIN LOGIC ---

function setupWebSocket() {
  socket = io();

  socket.on('connect', () => {
    console.log("✅ Connected to server");
    mySocketId = socket.id;
        
    // Register with server, sending the public key
    socket.emit('register-user', {
      id: socket.id,
      publicKey: myKeys.publicKey
    });
        
    document.getElementById('myId').textContent = `User_${mySocketId.substring(0, 4)}`;
  });
    
  socket.on('user-list', (users) => {
    updateUsersList(users);
  });
    
  // Handle incoming private messages (The Hybrid Decryption Flow)
  socket.on('private-message', (data) => {
    console.log("📩 Message from:", data.from.substring(0, 8));

    // Get sender's public key (needed for signature verification)
    socket.emit('get-public-key', { userId: data.from }, (senderPublicKey) => {

      if (!senderPublicKey) {
        showSystemMessage(`Message from ${data.from.substring(0, 4)} could not be processed (Missing Sender Key)`);
        return;
      }
      console.log("DEBUG C: Longitud de encryptedKey RECIBIDA:", data.encryptedKey ? data.encryptedKey.length : 'null'); // <-- ¡Añade esto!
      try {
        // AÑADIR VERIFICACIÓN DE DATOS ESENCIALES
        if (!data.encryptedKey || data.encryptedKey.length < 100) { 
          console.error("❌ Encrypted session key is missing or too short.");
          throw new Error("Corrupted or missing encryptedKey payload.");
        }

        // Desencriptar la clave de sesión AES con nuestra clave privada (RSA)
        const rsaDecryptor = new JSEncrypt();
        rsaDecryptor.setPrivateKey(myKeys.privateKey);
        const decryptedKeyJson = rsaDecryptor.decrypt(data.encryptedKey);

        if (!decryptedKeyJson) {
          throw new Error("Failed to decrypt session key (RSA failure). Possible key mismatch.");
        }
                  
        const keyData = JSON.parse(decryptedKeyJson);
                  
        // Reconstruir la clave de sesión AES/IV
        const sessionKey = {
          key: CryptoJS.enc.Base64.parse(keyData.key),
          iv: CryptoJS.enc.Base64.parse(keyData.iv)
        };
                  
        // Desencriptar el mensaje (Contenido) y verificar la firma (AES + RSA Verification)
        const result = decryptMessage(data.encrypted, sessionKey, senderPublicKey);
                  
        const senderName = `User ${data.from.substring(0, 4)}`;

        // Mostrar el resultado
        if (result.signatureIsValid) {
          console.log("✅ Signature is valid!");
          showMessage(`[VALID SIGNATURE] ${result.message}`, senderName, false);
        } else {
          console.warn("⚠️ Signature is INVALID!");
          showMessage(`[INVALID SIGNATURE] ${result.message}`, senderName, false); 
        }

      } catch (error) {
        console.error("❌ Failed to process message:", error);
        showSystemMessage("Could not process message (Hybrid failure)");
      }
    });
  });
}

// Send message (The Hybrid Encryption Flow)
function sendMessage() {
  const messageInput = document.getElementById('messageInput');
  const message = messageInput.value.trim();
    
  if (!message || !currentRecipient || !socket) {
    return;
  }
    
  console.log("📤 Sending to:", currentRecipient.substring(0, 8));

  // Obtener la clave pública del destinatario
  socket.emit('get-public-key', { userId: currentRecipient }, (recipientPublicKey) => {
    if (!recipientPublicKey) {
      console.error("❌ Recipient public key not available.");
      showSystemMessage('Cannot send: Recipient public key not available.');
      return;
    }

    try {
      // Generar la clave de sesión AES para este mensaje
      const sessionKey = generateAesKey();
      
      // Firmar y Encriptar el mensaje (Contenido) con AES
      const encryptedMessage = encryptMessage(message, sessionKey);
            
      // Preparar la clave AES para encriptar con RSA
      const keyData = {
        key: CryptoJS.enc.Base64.stringify(sessionKey.key),
        iv: CryptoJS.enc.Base64.stringify(sessionKey.iv)
      };
            
      // Encriptar la clave de sesión (Key + IV) con la clave pública del destinatario (RSA)
      const rsaEncryptor = new JSEncrypt();
      rsaEncryptor.setPublicKey(recipientPublicKey);
      const encryptedSessionKey = rsaEncryptor.encrypt(JSON.stringify(keyData));

      if (!encryptedSessionKey) {
        // Falla si la clave pública es inválida o el payload es muy grande (aunque aquí es pequeño)
        throw new Error("RSA Key Encryption failed. Check recipient's public key.");
      }
      console.log("DEBUG A: Longitud de encryptedKey ENVIADA:", encryptedSessionKey ? encryptedSessionKey.length : 'null');
      // Enviar el mensaje
      socket.emit('send-message', {
        to: currentRecipient,
        encrypted: encryptedMessage,         // Contenido cifrado con AES
        encryptedKey: encryptedSessionKey    // Clave AES cifrada con RSA
      });
            
      console.log("✅ Hybrid message signed, encrypted, and sent.");

      showMessage(message, 'You', true);
      messageInput.value = ''; 
      messageInput.focus();

    } catch (error) {
      console.error("❌ Failed to send:", error);
      showSystemMessage('Failed to send: ' + error.message);
    }
  });
}


// --- UI / HELPER FUNCTIONS ---

// Update users list (Simplified, removed session key status as it's per message now)
function updateUsersList(users) {
  const usersList = document.getElementById('usersList');
  usersList.innerHTML = '';
    
  const otherUsers = users.filter(user => user.id !== mySocketId);
    
  if (otherUsers.length === 0) {
    usersList.innerHTML = '<div class="no-users">No other users online</div>';
    return;
  }
    
  otherUsers.forEach(user => {
    const userDiv = document.createElement('div');
    userDiv.className = 'user-item';
    
    const isSelected = currentRecipient === user.id;
    const userName = `User ${user.id.substring(0, 4)}`;
        
    userDiv.innerHTML = `
      <div class="user-info">
        <div class="user-name">🔐 ${userName}</div>
        <div class="user-status">Secure</div>
      </div>
      <button class="select-btn ${isSelected ? 'selected' : ''}" data-id="${user.id}">
        ${isSelected ? '✓' : '💬'}
      </button>
    `;
        
    usersList.appendChild(userDiv);
        
    userDiv.querySelector('.select-btn').addEventListener('click', () => {
      selectUser(user.id);
    });
  });
}

// Select a user to chat with
function selectUser(userId) {
  currentRecipient = userId;
    
  // Update UI
  document.getElementById('currentChatUser').textContent = `User ${userId.substring(0, 4)}`;
  document.getElementById('messageInput').disabled = false;
  document.getElementById('sendButton').disabled = false;
    
  // Clear chat area
  const chatMessages = document.getElementById('chatMessages');
  chatMessages.innerHTML = `
    <div class="welcome-message">
      <h3>Chat with User ${userId.substring(0, 4)}</h3>
      <p>All messages are end-to-end encrypted using Hybrid Encryption and Digital Signatures.</p>
    </div>
  `;
    
  // Update user list selection
  document.querySelectorAll('.user-item').forEach(item => {
    const button = item.querySelector('.select-btn');
    const itemUserId = button.getAttribute('data-id');
        
    if (itemUserId === userId) {
      button.classList.add('selected');
      button.textContent = '✓';
    } else {
      button.classList.remove('selected');
      button.textContent = '💬';
    }
  });
}

// Show message in chat
function showMessage(message, sender, isSentByMe) {

  const chatMessages = document.getElementById('chatMessages');
    
  const welcomeMsg = chatMessages.querySelector('.welcome-message');
  if (welcomeMsg) welcomeMsg.remove();
    
  const messageDiv = document.createElement('div');
  messageDiv.className = `message ${isSentByMe ? 'sent' : 'received'}`;
    
  const timestamp = new Date().toLocaleTimeString([], { 
    hour: '2-digit', 
    minute: '2-digit'
  });
    
  messageDiv.innerHTML = `
    <div class="message-header">
      <span class="message-sender">${sender}</span>
      <span class="message-time">${timestamp}</span>
    </div>
    <div class="message-content">${message}</div>
  `;
    
  chatMessages.appendChild(messageDiv);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Show system message
function showSystemMessage(text) {
  const chatMessages = document.getElementById('chatMessages');
    
  const systemDiv = document.createElement('div');
  systemDiv.className = 'system-message';
  systemDiv.textContent = text;
    
  chatMessages.appendChild(systemDiv);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Setup event listeners
function setupEventListeners() {
  document.getElementById('sendButton').addEventListener('click', sendMessage);
    
  document.getElementById('messageInput').addEventListener('keypress', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
}

// Show RSA keys even the public and the private
document.getElementById('showMyKeys').addEventListener('click', function() {
  console.log("🔑 === YOUR RSA KEYS ===");
  console.log("Public Key:", myKeys.publicKey);
  console.log("Private Key:", myKeys.privateKey);
  console.log("========================");
  alert('Keys logged to console! Check Developer Tools (F12)');
});

document.getElementById('clearChat').addEventListener('click', function() {
  if (confirm("Clear all chat messages?")) {
    document.getElementById('chatMessages').innerHTML = `
      <div class="welcome-message">
        <p>Chat cleared. Select a user to start chatting.</p>
      </div>
    `;
  }
});