// Table Manager - Handles table lifecycle and player management
const { v4: uuidv4 } = require('uuid');
const db = require('./db');

class TableManager {
  constructor() {
    this.games = {}; // tableId -> PokerGame
    this.clients = new Map(); // ws -> { userId, tableId, playerId }
  }
  
  // Create a new table
  createTable(userId, nickname, settings = {}) {
    const tableId = uuidv4().substring(0, 8).toUpperCase();
    const host = db.getUser(userId);
    
    if (!host) {
      throw new Error('Host user not found');
    }
    
    db.createTable(tableId, userId, settings.name || `${nickname}'s Table`, settings);
    
    return {
      tableId,
      inviteCode: tableId,
      inviteLink: '/lobby.html?table=' + tableId,
      name: settings.name || (nickname + "'s Table"),
      hostId: userId
    };
  }
  
  // Get table info
  getTable(tableId) {
    return db.getTable(tableId);
  }
  
  // Join a table
  joinTable(tableId, userId, nickname, session = null) {
    const table = db.getTable(tableId);
    if (!table) {
      throw new Error('Table not found');
    }
    
    // Check if user already at table
    let existingPlayer = db.getPlayerByUserAndTable(userId, tableId);
    
    if (!existingPlayer) {
      // Check if user exists, if not create
      let user = db.getUser(userId);
      if (!user) {
        user = db.createUser(userId, nickname);
      }
      
      const seatNumber = db.getNextSeatNumber(tableId);
      const fullTable = db.getPlayersByTable(tableId);
      
      if (fullTable.length >= 9) {
        throw new Error('Table is full');
      }
      
      const playerId = uuidv4();
      existingPlayer = db.addPlayer(playerId, tableId, userId, seatNumber, table.starting_chips);
    } else {
      // Reconnecting - update connection status
      db.updatePlayerConnection(existingPlayer.player_id, 1);
    }
    
    if (session) {
      db.createSession(session, userId, tableId);
    }
    
    db.updateTableLastActive(tableId);
    
    return {
      playerId: existingPlayer.player_id,
      seatNumber: existingPlayer.seat_number,
      table: table,
      player: existingPlayer
    };
  }
  
  // Leave a table
  leaveTable(userId, tableId) {
    const player = db.getPlayerByUserAndTable(userId, tableId);
    if (player) {
      db.updatePlayerConnection(player.player_id, 0);
    }
    db.updateTableLastActive(tableId);
  }
  
  // Get players at table
  getPlayers(tableId) {
    return db.getPlayersByTable(tableId);
  }
  
  // Remove player from table
  removePlayer(tableId, playerId) {
    db.removePlayer(playerId);
  }
  
  // Update player chips
  updateChips(tableId, playerId, amount) {
    const player = db.getPlayer(playerId);
    if (!player || player.table_id !== tableId) {
      throw new Error('Player not found');
    }
    
    const newBalance = player.chip_balance + amount;
    db.updatePlayerChips(playerId, newBalance);
    
    // Log transaction
    const transactionId = uuidv4();
    db.addTransaction(transactionId, tableId, player.user_id, Math.abs(amount), amount > 0 ? 'ADD' : 'REMOVE');
    
    return newBalance;
  }
  
  // Get table state for client
  getTableState(tableId, forPlayer = null) {
    const table = db.getTable(tableId);
    if (!table) return null;
    
    const players = db.getPlayersByTable(tableId);
    const chatMessages = db.getChatMessages(tableId);
    
    let gameState = null;
    if (this.games[tableId]) {
      gameState = this.games[tableId].getPublicState(forPlayer);
    }
    
    return {
      table: table,
      players: players.map(p => ({
        playerId: p.player_id,
        userId: p.user_id,
        nickname: p.nickname,
        seatNumber: p.seat_number,
        chipBalance: p.chip_balance,
        status: p.status,
        connected: p.connected
      })),
      chatMessages: chatMessages,
      gameState: gameState
    };
  }
  
  // Get game for a table
  getGame(tableId) {
    return this.games[tableId];
  }
  
  // Set game for a table
  setGame(tableId, game) {
    this.games[tableId] = game;
  }
  
  // Register client connection
  registerClient(ws, userId, tableId, playerId) {
    this.clients.set(ws, { userId, tableId, playerId });
  }
  
  // Get client info
  getClientInfo(ws) {
    return this.clients.get(ws);
  }
  
  // Remove client
  removeClient(ws) {
    const info = this.clients.get(ws);
    if (info) {
      this.clients.delete(ws);
      db.updatePlayerConnection(info.playerId, 0);
    }
  }
  
  // Get all clients at a table
  getTableClients(tableId) {
    const result = [];
    for (const [ws, info] of this.clients) {
      if (info.tableId === tableId) {
        result.push(ws);
      }
    }
    return result;
  }
  
  // Start a game
  startGame(tableId, PokerGame, turnTimeLimit = 30) {
    const table = db.getTable(tableId);
    if (!table) {
      throw new Error('Table not found');
    }
    
    const activePlayers = db.getActivePlayers(tableId);
    if (activePlayers.length < 2) {
      throw new Error('Need at least 2 players');
    }
    
    const game = new PokerGame(tableId, db);
    game.initializeHand(activePlayers);
    game.turnTimeLimit = turnTimeLimit;
    this.games[tableId] = game;
    
    db.updateTableStatus(tableId, 'playing');
    
    return game;
  }
  
  // End a game
  endGame(tableId) {
    db.updateTableStatus(tableId, 'waiting');
    delete this.games[tableId];
  }
  
  // Delete table
  deleteTable(tableId) {
    this.endGame(tableId);
    db.deleteTable(tableId);
  }
  
  // Handle player disconnect timeout
  handleDisconnectTimeout(tableId, playerId) {
    const player = db.getPlayer(playerId);
    if (player && player.status === 'seated') {
      const game = this.games[tableId];
      if (game) {
        // Auto-fold the player
        const action = game.processAction(playerId, 'fold', 0);
        if (action.success) {
          db.updatePlayerStatus(playerId, 'folded');
        }
      }
    }
  }
  
  // Validate invite code
  validateInviteCode(tableId, inviteCode) {
    // Allow access if tableId matches or inviteCode ends with tableId
    const table = db.getTable(tableId);
    if (table && (table.table_id === inviteCode || table.table_id.endsWith(inviteCode))) {
      return true;
    }
    return false;
  }
}

module.exports = TableManager;