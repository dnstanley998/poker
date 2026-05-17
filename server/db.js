const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, '..', 'data', 'poker.db');
const db = new Database(dbPath);

// Initialize database schema
function initDatabase() {
  db.exec(`
    -- Users table
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      nickname TEXT NOT NULL,
      role TEXT DEFAULT 'player',
      created_at INTEGER NOT NULL
    );

    -- Tables table
    CREATE TABLE IF NOT EXISTS tables (
      table_id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT DEFAULT 'waiting',
      small_blind INTEGER DEFAULT 5,
      big_blind INTEGER DEFAULT 10,
      starting_chips INTEGER DEFAULT 1000,
      turn_timer INTEGER DEFAULT 30,
      allow_spectators INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL,
      last_active INTEGER NOT NULL,
      FOREIGN KEY (host_id) REFERENCES users(user_id)
    );

    -- Players table
    CREATE TABLE IF NOT EXISTS players (
      player_id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      seat_number INTEGER,
      chip_balance INTEGER DEFAULT 1000,
      status TEXT DEFAULT 'seated',
      connected INTEGER DEFAULT 1,
      last_active INTEGER NOT NULL,
      FOREIGN KEY (table_id) REFERENCES tables(table_id),
      FOREIGN KEY (user_id) REFERENCES users(user_id)
    );

    -- Game state table
    CREATE TABLE IF NOT EXISTS game_state (
      table_id TEXT PRIMARY KEY,
      deck TEXT,
      community_cards TEXT,
      pot INTEGER DEFAULT 0,
      side_pots TEXT,
      current_turn INTEGER,
      round_stage TEXT DEFAULT 'preflop',
      dealer_seat INTEGER DEFAULT 0,
      bets TEXT,
      FOREIGN KEY (table_id) REFERENCES tables(table_id)
    );

    -- Transactions table
    CREATE TABLE IF NOT EXISTS transactions (
      transaction_id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      type TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (table_id) REFERENCES tables(table_id),
      FOREIGN KEY (user_id) REFERENCES users(user_id)
    );

    -- Chat messages table
    CREATE TABLE IF NOT EXISTS chat_messages (
      message_id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (table_id) REFERENCES tables(table_id)
    );

    -- Sessions table for reconnection
    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      table_id TEXT,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id)
    );

    -- Create indexes
    CREATE INDEX IF NOT EXISTS idx_players_table ON players(table_id);
    CREATE INDEX IF NOT EXISTS idx_players_user ON players(user_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_table ON transactions(table_id);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_table ON chat_messages(table_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);
  
  console.log('Database initialized');
}

// User operations
function createUser(userId, nickname) {
  const stmt = db.prepare(`
    INSERT INTO users (user_id, nickname, role, created_at)
    VALUES (?, ?, 'player', ?)
  `);
  stmt.run(userId, nickname, Date.now());
  return { userId, nickname, role: 'player' };
}

function getUser(userId) {
  const stmt = db.prepare('SELECT * FROM users WHERE user_id = ?');
  return stmt.get(userId);
}

function getUserByNickname(nickname) {
  const stmt = db.prepare('SELECT * FROM users WHERE nickname = ?');
  return stmt.get(nickname);
}

// Table operations
function createTable(tableId, hostId, name, settings = {}) {
  const stmt = db.prepare(`
    INSERT INTO tables (table_id, host_id, name, status, small_blind, big_blind, starting_chips, turn_timer, allow_spectators, created_at, last_active)
    VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    tableId, hostId, name,
    settings.smallBlind || 5,
    settings.bigBlind || 10,
    settings.startingChips || 1000,
    settings.turnTimer || 30,
    settings.allowSpectators !== false ? 1 : 0,
    Date.now(), Date.now()
  );
  
  // Initialize game state
  const gameStateStmt = db.prepare(`
    INSERT INTO game_state (table_id, community_cards, pot, side_pots, current_turn, round_stage, dealer_seat, bets)
    VALUES (?, '[]', 0, '[]', 0, 'preflop', 0, '{}')
  `);
  gameStateStmt.run(tableId);
  
  return getTable(tableId);
}

function getTable(tableId) {
  const stmt = db.prepare('SELECT * FROM tables WHERE table_id = ?');
  return stmt.get(tableId);
}

function getTableByCode(inviteCode) {
  const stmt = db.prepare('SELECT * FROM tables WHERE table_id = ? OR table_id LIKE ?');
  return stmt.get(inviteCode, `%${inviteCode}%`);
}

function updateTableStatus(tableId, status) {
  const stmt = db.prepare('UPDATE tables SET status = ?, last_active = ? WHERE table_id = ?');
  stmt.run(status, Date.now(), tableId);
}

function updateTableLastActive(tableId) {
  const stmt = db.prepare('UPDATE tables SET last_active = ? WHERE table_id = ?');
  stmt.run(Date.now(), tableId);
}

function deleteTable(tableId) {
  // Delete related records first
  db.prepare('DELETE FROM chat_messages WHERE table_id = ?').run(tableId);
  db.prepare('DELETE FROM transactions WHERE table_id = ?').run(tableId);
  db.prepare('DELETE FROM game_state WHERE table_id = ?').run(tableId);
  db.prepare('DELETE FROM players WHERE table_id = ?').run(tableId);
  db.prepare('DELETE FROM tables WHERE table_id = ?').run(tableId);
}

function getTablesToDelete() {
  const sevenDaysAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
  const stmt = db.prepare('SELECT table_id FROM tables WHERE last_active < ?');
  return stmt.all(sevenDaysAgo);
}

// Player operations
function addPlayer(playerId, tableId, userId, seatNumber, chipBalance) {
  const stmt = db.prepare(`
    INSERT INTO players (player_id, table_id, user_id, seat_number, chip_balance, status, connected, last_active)
    VALUES (?, ?, ?, ?, ?, 'seated', 1, ?)
  `);
  stmt.run(playerId, tableId, userId, seatNumber, chipBalance, Date.now());
  return getPlayer(playerId);
}

function getPlayer(playerId) {
  const stmt = db.prepare(`
    SELECT p.*, u.nickname 
    FROM players p 
    JOIN users u ON p.user_id = u.user_id 
    WHERE p.player_id = ?
  `);
  return stmt.get(playerId);
}

function getPlayersByTable(tableId) {
  const stmt = db.prepare(`
    SELECT p.*, u.nickname 
    FROM players p 
    JOIN users u ON p.user_id = u.user_id 
    WHERE p.table_id = ?
    ORDER BY p.seat_number
  `);
  return stmt.all(tableId);
}

function getPlayerByUserAndTable(userId, tableId) {
  const stmt = db.prepare(`
    SELECT p.*, u.nickname 
    FROM players p 
    JOIN users u ON p.user_id = u.user_id 
    WHERE p.user_id = ? AND p.table_id = ?
  `);
  return stmt.get(userId, tableId);
}

function updatePlayerChips(playerId, amount) {
  const stmt = db.prepare('UPDATE players SET chip_balance = ?, last_active = ? WHERE player_id = ?');
  stmt.run(amount, Date.now(), playerId);
}

function updatePlayerStatus(playerId, status) {
  const stmt = db.prepare('UPDATE players SET status = ?, last_active = ? WHERE player_id = ?');
  stmt.run(status, Date.now(), playerId);
}

function updatePlayerConnection(playerId, connected) {
  const stmt = db.prepare('UPDATE players SET connected = ?, last_active = ? WHERE player_id = ?');
  stmt.run(connected ? 1 : 0, Date.now(), playerId);
}

function getNextSeatNumber(tableId) {
  const stmt = db.prepare('SELECT MAX(seat_number) as max_seat FROM players WHERE table_id = ?');
  const result = stmt.get(tableId);
  if (!result.max_seat) return 0;
  return (result.max_seat % 8) + 1;
}

function removePlayer(playerId) {
  db.prepare('DELETE FROM players WHERE player_id = ?').run(playerId);
}

function getActivePlayers(tableId) {
  const stmt = db.prepare(`
    SELECT p.*, u.nickname 
    FROM players p 
    JOIN users u ON p.user_id = u.user_id 
    WHERE p.table_id = ? AND p.status = 'seated'
    ORDER BY p.seat_number
  `);
  return stmt.all(tableId);
}

// Game state operations
function getGameState(tableId) {
  const stmt = db.prepare('SELECT * FROM game_state WHERE table_id = ?');
  return stmt.get(tableId);
}

function updateGameState(tableId, state) {
  const stmt = db.prepare(`
    UPDATE game_state SET 
      deck = ?, 
      community_cards = ?, 
      pot = ?, 
      side_pots = ?, 
      current_turn = ?, 
      round_stage = ?, 
      dealer_seat = ?,
      bets = ?
    WHERE table_id = ?
  `);
  stmt.run(
    state.deck,
    state.communityCards,
    state.pot,
    state.sidePots,
    state.currentTurn,
    state.roundStage,
    state.dealerSeat,
    state.bets,
    tableId
  );
}

// Transaction operations
function addTransaction(transactionId, tableId, userId, amount, type) {
  const stmt = db.prepare(`
    INSERT INTO transactions (transaction_id, table_id, user_id, amount, type, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  stmt.run(transactionId, tableId, userId, amount, type, Date.now());
}

function getTransactions(tableId) {
  const stmt = db.prepare('SELECT * FROM transactions WHERE table_id = ? ORDER BY timestamp DESC LIMIT 50');
  return stmt.all(tableId);
}

// Chat message operations
function addChatMessage(messageId, tableId, senderId, senderName, message) {
  const stmt = db.prepare(`
    INSERT INTO chat_messages (message_id, table_id, sender_id, sender_name, message, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  stmt.run(messageId, tableId, senderId, senderName, message, Date.now());
}

function getChatMessages(tableId, limit = 50) {
  const stmt = db.prepare(`
    SELECT * FROM chat_messages WHERE table_id = ? ORDER BY timestamp DESC LIMIT ?
  `);
  return stmt.all(tableId, limit).reverse();
}

// Session operations
function createSession(sessionId, userId, tableId) {
  const expiresAt = Date.now() + (60 * 60 * 1000); // 1 hour
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO sessions (session_id, user_id, table_id, expires_at)
    VALUES (?, ?, ?, ?)
  `);
  stmt.run(sessionId, userId, tableId, expiresAt);
}

function getSession(sessionId) {
  const stmt = db.prepare('SELECT * FROM sessions WHERE session_id = ? AND expires_at > ?');
  return stmt.get(sessionId, Date.now());
}

function invalidateSession(sessionId) {
  db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId);
}

function cleanExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

module.exports = {
  db,
  initDatabase,
  createUser,
  getUser,
  getUserByNickname,
  createTable,
  getTable,
  getTableByCode,
  updateTableStatus,
  updateTableLastActive,
  deleteTable,
  getTablesToDelete,
  addPlayer,
  getPlayer,
  getPlayersByTable,
  getPlayerByUserAndTable,
  updatePlayerChips,
  updatePlayerStatus,
  updatePlayerConnection,
  getNextSeatNumber,
  removePlayer,
  getActivePlayers,
  getGameState,
  updateGameState,
  addTransaction,
  getTransactions,
  addChatMessage,
  getChatMessages,
  createSession,
  getSession,
  invalidateSession,
  cleanExpiredSessions
};