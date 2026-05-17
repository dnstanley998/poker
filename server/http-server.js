// HTTP Server - Express + WebSocket
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const db = require('./db');
const TableManager = require('./table-manager');
const { PokerGame } = require('./game-engine');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Initialize database
db.initDatabase();

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Table Manager
const tableManager = new TableManager();

// Rate limiting
const rateLimits = new Map();
const RATE_LIMIT = 10; // actions per second
const RATE_WINDOW = 1000; // 1 second

function checkRateLimit(ws, actionType) {
  const now = Date.now();
  const key = ws._socket.remoteAddress + actionType;
  
  if (!rateLimits.has(key)) {
    rateLimits.set(key, { count: 0, windowStart: now });
  }
  
  const limit = rateLimits.get(key);
  if (now - limit.windowStart > RATE_WINDOW) {
    limit.count = 0;
    limit.windowStart = now;
  }
  
  limit.count++;
  if (limit.count > RATE_LIMIT) {
    return false;
  }
  return true;
}

// Broadcast to all clients at a table
function broadcastTable(tableId, message, excludeWs = null) {
  const clients = tableManager.getTableClients(tableId);
  for (const client of clients) {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(message));
    }
  }
}

// WebSocket connection handler
wss.on('connection', (ws, req) => {
  console.log('Client connected');
  
  ws.on('message', (data) => {
    try {
      if (!checkRateLimit(ws, 'message')) {
        ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Rate limit exceeded' } }));
        return;
      }
      
      const message = JSON.parse(data);
      handleMessage(ws, message);
    } catch (error) {
      console.error('Error handling message:', error);
      ws.send(JSON.stringify({ type: 'ERROR', payload: { message: error.message } }));
    }
  });
  
  ws.on('close', () => {
    const info = tableManager.getClientInfo(ws);
    if (info) {
      tableManager.removeClient(ws);
      // Notify others
      broadcastTable(info.tableId, {
        type: 'PLAYER_LEFT',
        payload: { playerId: info.playerId }
      }, ws);
    }
    console.log('Client disconnected');
  });
  
  ws.on('error', (error) => {
    console.error('WebSocket error:', error);
  });
});

// Handle incoming messages
function handleMessage(ws, message) {
  const { type, payload } = message;
  
  switch (type) {
    case 'CREATE_TABLE':
      handleCreateTable(ws, payload);
      break;
      
    case 'JOIN_TABLE':
      handleJoinTable(ws, payload);
      break;
      
    case 'PLAYER_ACTION':
      handlePlayerAction(ws, payload);
      break;
      
    case 'START_GAME':
      handleStartGame(ws);
      break;
      
    case 'ADD_CREDITS':
      handleAddCredits(ws, payload);
      break;
      
    case 'REMOVE_PLAYER':
      handleRemovePlayer(ws, payload);
      break;
      
    case 'SEND_CHAT':
      handleChat(ws, payload);
      break;
      
    case 'RECONNECT':
      handleReconnect(ws, payload);
      break;
      
    case 'LEAVE_TABLE':
      handleLeaveTable(ws);
      break;
      
    case 'GET_TABLE_STATE':
      handleGetTableState(ws, payload);
      break;
      
    default:
      ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Unknown message type' } }));
  }
}

// Handle create table
function handleCreateTable(ws, payload) {
  const { nickname, settings } = payload;
  const userId = uuidv4();
  
  // Create user
  const user = db.createUser(userId, nickname);
  
  // Create table
  const table = tableManager.createTable(userId, nickname, settings);
  
  // Join as host
  const join = tableManager.joinTable(table.tableId, userId, nickname);
  
  // Register client
  tableManager.registerClient(ws, userId, table.tableId, join.playerId);
  
  ws.send(JSON.stringify({
    type: 'TABLE_CREATED',
    payload: {
      userId,
      playerId: join.playerId,
      tableId: table.tableId,
      inviteCode: table.inviteCode,
      inviteLink: table.inviteLink,
      table: tableManager.getTableState(table.tableId, join.playerId)
    }
  }));
}

// Handle join table
function handleJoinTable(ws, payload) {
  const { tableId, inviteCode, nickname, isSpectator = false } = payload;
  
  // Validate invite
  if (!tableManager.validateInviteCode(tableId, inviteCode)) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Invalid invite code' } }));
    return;
  }
  
  const userId = uuidv4();
  const sessionId = uuidv4();
  
  // Join table
  const join = tableManager.joinTable(tableId, userId, nickname, sessionId);
  
  // Register client
  tableManager.registerClient(ws, userId, tableId, join.playerId);
  
  ws.send(JSON.stringify({
    type: 'TABLE_JOINED',
    payload: {
      userId,
      playerId: join.playerId,
      sessionId,
      tableId,
      table: tableManager.getTableState(tableId, join.playerId)
    }
  }));
  
  // Notify other players
  broadcastTable(tableId, {
    type: 'PLAYER_JOINED',
    payload: {
      player: join.player,
      table: tableManager.getTableState(tableId)
    }
  }, ws);
}

// Handle player action
function handlePlayerAction(ws, payload) {
  const { playerId, action, amount } = payload;
  
  const info = tableManager.getClientInfo(ws);
  if (!info || info.playerId !== playerId) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Not authorized' } }));
    return;
  }
  
  const game = tableManager.getGame(info.tableId);
  if (!game) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'No active game' } }));
    return;
  }
  
  const result = game.processAction(playerId, action, amount);
  
  if (!result.success) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: result.error } }));
    return;
  }
  
  // Broadcast update
  broadcastTable(info.tableId, {
    type: 'TABLE_STATE_UPDATE',
    payload: tableManager.getTableState(info.tableId)
  });
  
  // Check if hand ended
  if (result.stage === 'showdown') {
    broadcastTable(info.tableId, {
      type: 'SHOWDOWN',
      payload: {
        winners: result.winners,
        results: result.results,
        pot: result.pot
      }
    });
  }
  
  // Start next turn
  const nextState = game.nextTurn();
  broadcastTable(info.tableId, {
    type: 'TABLE_STATE_UPDATE',
    payload: tableManager.getTableState(info.tableId)
  });
  
  // Start turn timer for next player
  const table = db.getTable(info.tableId);
  const nextPlayer = game.state.players.find(p => p.seat_number === game.state.currentTurn);
  if (nextPlayer && nextPlayer.status === 'seated' && game.state.roundStage !== 'showdown') {
    game.startTurnTimer(() => {
      handlePlayerAction(ws, { playerId: nextPlayer.player_id, action: 'fold', amount: 0 });
    }, table.turn_timer);
  }
}

// Handle start game
function handleStartGame(ws) {
  const info = tableManager.getClientInfo(ws);
  if (!info) return;
  
  const table = tableManager.getTable(info.tableId);
  if (!table || table.host_id !== info.userId) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Only host can start game' } }));
    return;
  }
  
  const game = tableManager.startGame(info.tableId, PokerGame, table.turn_timer);
  
  // Deal hole cards
  const hands = game.dealHoleCards();
  
  // Post blinds
  const activePlayers = game.getActivePlayers();
  const smallBlindPlayer = activePlayers[(game.state.dealerSeat + 1) % activePlayers.length];
  const bigBlindPlayer = activePlayers[(game.state.dealerSeat + 2) % activePlayers.length];
  
  game.processAction(smallBlindPlayer.player_id, 'call', table.small_blind);
  game.processAction(bigBlindPlayer.player_id, 'raise', table.big_blind);
  
  game.saveGameState();
  
  // Broadcast to all
  broadcastTable(info.tableId, {
    type: 'TABLE_STATE_UPDATE',
    payload: tableManager.getTableState(info.tableId)
  });
  
  broadcastTable(info.tableId, {
    type: 'GAME_STARTED',
    payload: { hands: {} } // Hands are dealt secretly
  });
}

// Handle add credits
function handleAddCredits(ws, payload) {
  const { playerId, amount } = payload;
  
  const info = tableManager.getClientInfo(ws);
  if (!info) return;
  
  const table = tableManager.getTable(info.tableId);
  if (!table || table.host_id !== info.userId) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Only host can add credits' } }));
    return;
  }
  
  const newBalance = tableManager.updateChips(info.tableId, playerId, amount);
  
  // Broadcast update
  broadcastTable(info.tableId, {
    type: 'CREDIT_UPDATE',
    payload: { playerId, balance: newBalance }
  });
}

// Handle remove player
function handleRemovePlayer(ws, payload) {
  const { playerId } = payload;
  
  const info = tableManager.getClientInfo(ws);
  if (!info) return;
  
  const table = tableManager.getTable(info.tableId);
  if (!table || table.host_id !== info.userId) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Only host can remove players' } }));
    return;
  }
  
  tableManager.removePlayer(info.tableId, playerId);
  
  broadcastTable(info.tableId, {
    type: 'PLAYER_REMOVED',
    payload: { playerId }
  });
}

// Handle chat
function handleChat(ws, payload) {
  const { message } = payload;
  
  const info = tableManager.getClientInfo(ws);
  if (!info) return;
  
  // Validate message
  if (!message || message.trim().length === 0 || message.length > 500) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Invalid message' } }));
    return;
  }
  
  const user = db.getUser(info.userId);
  if (!user) return;
  
  const messageId = uuidv4();
  db.addChatMessage(messageId, info.tableId, info.userId, user.nickname, message);
  
  broadcastTable(info.tableId, {
    type: 'CHAT_MESSAGE',
    payload: {
      messageId,
      senderId: info.userId,
      senderName: user.nickname,
      message: message,
      timestamp: Date.now()
    }
  });
}

// Handle reconnect
function handleReconnect(ws, payload) {
  const { sessionId, userId, tableId } = payload;
  
  const session = db.getSession(sessionId);
  if (!session || session.user_id !== userId || session.table_id !== tableId) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Invalid session' } }));
    return;
  }
  
  const player = db.getPlayerByUserAndTable(userId, tableId);
  if (!player) {
    ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Player not found' } }));
    return;
  }
  
  db.updatePlayerConnection(player.player_id, 1);
  tableManager.registerClient(ws, userId, tableId, player.player_id);
  
  ws.send(JSON.stringify({
    type: 'RECONNECTED',
    payload: {
      table: tableManager.getTableState(tableId, player.player_id)
    }
  }));
}

// Handle leave table
function handleLeaveTable(ws) {
  const info = tableManager.getClientInfo(ws);
  if (!info) return;
  
  tableManager.leaveTable(info.userId, info.tableId);
  
  ws.send(JSON.stringify({
    type: 'LEFT_TABLE',
    payload: {}
  }));
}

// Handle get table state
function handleGetTableState(ws, payload) {
  const { tableId, playerId } = payload;
  
  ws.send(JSON.stringify({
    type: 'TABLE_STATE',
    payload: tableManager.getTableState(tableId, playerId)
  }));
}

// API Routes
app.get('/api/table/:tableId', (req, res) => {
  const table = tableManager.getTable(req.params.tableId);
  if (!table) {
    res.status(404).json({ error: 'Table not found' });
    return;
  }
  res.json({ table });
});

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Poker server running on port ${PORT}`);
});

// Cleanup old tables periodically
setInterval(() => {
  const tables = db.getTablesToDelete();
  for (const { table_id } of tables) {
    console.log(`Deleting inactive table: ${table_id}`);
    tableManager.deleteTable(table_id);
  }
  db.cleanExpiredSessions();
}, 60 * 60 * 1000); // Every hour

module.exports = { app, server, wss };