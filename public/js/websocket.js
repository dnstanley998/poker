// WebSocket Client - Handles real-time communication with server

class WSClient {
  constructor() {
    this.ws = null;
    this.url = this.getWebSocketURL();
    this.lastState = null;
    this.handlers = new Map();
    this.connected = false;
    this.reconnectInterval = null;
  }
  
  getWebSocketURL() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    return protocol + '//' + host;
  }
  
  connect() {
    return new Promise((resolve, reject) => {
      try {
        this.ws = new WebSocket(this.url);
        
        this.ws.onopen = () => {
          console.log('WebSocket connected');
          this.connected = true;
          resolve();
        };
        
        this.ws.onmessage = (event) => {
          try {
            const message = JSON.parse(event.data);
            this.handleMessage(message);
          } catch (error) {
            console.error('Error parsing message:', error);
          }
        };
        
        this.ws.onclose = () => {
          console.log('WebSocket disconnected');
          this.connected = false;
        };
        
        this.ws.onerror = (error) => {
          console.error('WebSocket error:', error);
          reject(error);
        };
      } catch (error) {
        reject(error);
      }
    });
  }
  
  send(message) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Not connected');
    }
    this.ws.send(JSON.stringify(message));
  }
  
  sendAndWait(message) {
    return new Promise((resolve, reject) => {
      const type = message.type;
      
      const handler = (data) => {
        if (data.type === type) {
          this.off(handler);
          resolve(data.payload);
        } else if (data.type === 'ERROR') {
          this.off(handler);
          reject(new Error(data.payload.message));
        }
      };
      
      this.on(handler);
      this.send(message);
    });
  }
  
  handleMessage(message) {
    const { type, payload } = message;
    
    // Store last state
    if (type === 'TABLE_STATE_UPDATE') {
      this.lastState = payload;
    }
    
    // Call handlers
    const handlers = this.handlers.get(type) || [];
    for (const handler of handlers) {
      handler(payload);
    }
  }
  
  on(type, handler) {
    if (!this.handlers.has(type)) {
      this.handlers.set(type, []);
    }
    this.handlers.get(type).push(handler);
  }
  
  off(handler) {
    for (const handlers of this.handlers.values()) {
      const index = handlers.indexOf(handler);
      if (index >= 0) {
        handlers.splice(index, 1);
      }
    }
  }
  
  // API methods
  async createTable(nickname, settings = {}) {
    return new Promise((resolve, reject) => {
      this.connect().then(() => {
        this.ws.onmessage = (event) => {
          const message = JSON.parse(event.data);
          if (message.type === 'TABLE_CREATED') {
            resolve(message.payload);
          } else if (message.type === 'ERROR') {
            reject(new Error(message.payload.message));
          } else {
            this.handleMessage(message);
          }
        };
        this.send({ type: 'CREATE_TABLE', payload: { nickname, settings } });
      }).catch(reject);
    });
  }
  
  async joinTable(tableId, nickname) {
    return new Promise((resolve, reject) => {
      this.connect().then(() => {
        this.ws.onmessage = (event) => {
          const message = JSON.parse(event.data);
          if (message.type === 'TABLE_JOINED') {
            resolve(message.payload);
          } else if (message.type === 'ERROR') {
            reject(new Error(message.payload.message));
          } else {
            this.handleMessage(message);
          }
        };
        this.send({ type: 'JOIN_TABLE', payload: { tableId, inviteCode: tableId, nickname } });
      }).catch(reject);
    });
  }
  
  async getTableState(tableId, forPlayer = null) {
    return new Promise((resolve, reject) => {
      this.connect().then(() => {
        this.ws.onmessage = (event) => {
          const message = JSON.parse(event.data);
          if (message.type === 'TABLE_STATE') {
            resolve(message.payload);
          } else if (message.type === 'ERROR') {
            reject(new Error(message.payload.message));
          } else {
            this.handleMessage(message);
          }
        };
        this.send({ type: 'GET_TABLE_STATE', payload: { tableId, playerId: forPlayer } });
      }).catch(reject);
    });
  }
  
  async playerAction(playerId, action, amount = 0) {
    this.send({ type: 'PLAYER_ACTION', payload: { playerId, action, amount } });
  }
  
  async sendStartGame() {
    this.send({ type: 'START_GAME', payload: {} });
  }
  
  async addCredits(playerId, amount) {
    this.send({ type: 'ADD_CREDITS', payload: { playerId, amount } });
  }
  
  async removePlayer(playerId) {
    this.send({ type: 'REMOVE_PLAYER', payload: { playerId } });
  }
  
  async sendChat(message) {
    this.send({ type: 'SEND_CHAT', payload: { message } });
  }
  
  async reconnect(sessionId, userId, tableId) {
    return new Promise((resolve, reject) => {
      this.connect().then(() => {
        this.ws.onmessage = (event) => {
          const message = JSON.parse(event.data);
          if (message.type === 'RECONNECTED') {
            resolve(message.payload);
          } else if (message.type === 'ERROR') {
            reject(new Error(message.payload.message));
          } else {
            this.handleMessage(message);
          }
        };
        this.send({ type: 'RECONNECT', payload: { sessionId, userId, tableId } });
      }).catch(reject);
    });
  }
  
  async leaveTable() {
    this.send({ type: 'LEAVE_TABLE', payload: {} });
    if (this.ws) {
      this.ws.close();
    }
  }
}

// Create global instance
const wsClient = new WSClient();