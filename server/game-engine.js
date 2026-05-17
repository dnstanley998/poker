// Game Engine - Core Texas Hold'em logic
const { v4: uuidv4 } = require('uuid');
const { HandEvaluator, Card } = require('./card-evaluator');

const STAGES = ['preflop', 'flop', 'turn', 'river', 'showdown'];
const STAGE_BETS_REQUIRED = {
  preflop: false, // Big blind already posted
  flop: false,
  turn: false,
  river: false,
  showdown: true
};

class PokerGame {
  constructor(tableId, db) {
    this.tableId = tableId;
    this.db = db;
    this.evaluator = new HandEvaluator();
    this.state = {
      deck: [],
      communityCards: [],
      pot: 0,
      sidePots: [],
      currentTurn: 0,
      roundStage: 'preflop',
      dealerSeat: 0,
      bets: {},
      players: [],
      hands: {},
      currentBet: 0,
      lastAggressor: -1,
      bettingComplete: false,
      showdownResults: null,
      winner: null
    };
    this.turnTimer = null;
    this.turnTimeLeft = 0;
  }
  
  // Initialize a new hand
  initializeHand(players) {
    this.state.players = players;
    this.state.deck = this.evaluator.shuffle(this.evaluator.createDeck());
    this.state.communityCards = [];
    this.state.pot = 0;
    this.state.sidePots = [];
    this.state.bets = {};
    this.state.currentBet = 0;
    this.state.lastAggressor = -1;
    this.state.bettingComplete = false;
    this.state.showdownResults = null;
    this.state.winner = null;
    this.state.hands = {};
    
    for (const player of players) {
      this.state.bets[player.seatNumber] = 0;
    }
    
    // Rotate dealer
    const currentDealer = this.getGameStateValue('dealer_seat');
    this.state.dealerSeat = this.rotateSeat(currentDealer, players.length);
  }
  
  // Deal hole cards
  dealHoleCards() {
    const hands = {};
    for (const player of this.state.players) {
      const holeCards = [
        this.evaluator.deal(this.state.deck, 1)[0],
        this.evaluator.deal(this.state.deck, 1)[0]
      ];
      hands[player.seatNumber] = holeCards;
      this.state.hands[player.seatNumber] = holeCards.map(c => c.toString());
    }
    return hands;
  }
  
  // Deal community cards based on stage
  dealCommunityCards() {
    let cards = [];
    switch (this.state.roundStage) {
      case 'flop':
        cards = this.evaluator.deal(this.state.deck, 3);
        break;
      case 'turn':
      case 'river':
        cards = this.evaluator.deal(this.state.deck, 1);
        break;
    }
    
    for (const card of cards) {
      this.state.communityCards.push(card.toString());
    }
    return this.state.communityCards;
  }
  
  // Get the game state for database storage
  getGameStateValue(key) {
    const state = this.db.getGameState(this.tableId);
    return state ? state[key] : null;
  }
  
  // Save game state to database
  saveGameState() {
    this.db.updateGameState(this.tableId, {
      deck: JSON.stringify(this.state.deck),
      communityCards: JSON.stringify(this.state.communityCards),
      pot: this.state.pot,
      sidePots: JSON.stringify(this.state.sidePots),
      currentTurn: this.state.currentTurn,
      roundStage: this.state.roundStage,
      dealerSeat: this.state.dealerSeat,
      bets: JSON.stringify(this.state.bets)
    });
  }
  
  // Rotate to next seat
  rotateSeat(currentSeat, playerCount) {
    for (let i = 1; i <= playerCount; i++) {
      const next = (currentSeat + i) % 9;
      const player = this.state.players.find(p => p.seat_number === next && p.status === 'seated' && p.chip_balance > 0);
      if (player) return next;
    }
    return currentSeat;
  }
  
  // Get eligible players for current turn
  getActivePlayers() {
    return this.state.players.filter(p => p.status === 'seated' && p.chip_balance > 0);
  }
  
  // Process a player action
  processAction(playerId, action, amount) {
    const player = this.state.players.find(p => p.player_id === playerId);
    if (!player) {
      return { success: false, error: 'Player not found' };
    }
    
    if (player.seat_number !== this.state.currentTurn) {
      return { success: false, error: 'Not your turn' };
    }
    
    // Clear turn timer
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    
    switch (action) {
      case 'fold':
        player.status = 'folded';
        this.db.updatePlayerStatus(player.player_id, 'folded');
        break;
        
      case 'check':
        if (this.state.currentBet > this.state.bets[player.seat_number]) {
          return { success: false, error: 'Cannot check - must call or raise' };
        }
        // Check is fine
        break;
        
      case 'call':
        const toCall = this.state.currentBet - this.state.bets[player.seat_number];
        if (toCall > player.chip_balance) {
          // All-in
          this.state.bets[player.seat_number] += player.chip_balance;
          this.state.pot += player.chip_balance;
          player.chip_balance = 0;
          this.db.updatePlayerChips(player.player_id, 0);
        } else {
          this.state.bets[player.seat_number] += toCall;
          this.state.pot += toCall;
          player.chip_balance -= toCall;
          this.db.updatePlayerChips(player.player_id, player.chip_balance);
        }
        break;
        
      case 'raise':
      case 'bet':
        const raiseAmount = amount || this.state.currentBet * 2;
        const totalBet = raiseAmount;
        if (totalBet > player.chip_balance + this.state.bets[player.seat_number]) {
          return { success: false, error: 'Not enough chips' };
        }
        const additionalBet = totalBet - this.state.bets[player.seat_number];
        this.state.bets[player.seat_number] = totalBet;
        this.state.pot += additionalBet;
        player.chip_balance -= additionalBet;
        this.state.currentBet = totalBet;
        this.db.updatePlayerChips(player.player_id, player.chip_balance);
        this.state.lastAggressor = player.seat_number;
        break;
        
      case 'all_in':
        const allInAmount = player.chip_balance + this.state.bets[player.seat_number];
        this.state.bets[player.seat_number] = allInAmount;
        this.state.pot += player.chip_balance;
        if (allInAmount > this.state.currentBet) {
          this.state.currentBet = allInAmount;
          this.state.lastAggressor = player.seat_number;
        }
        player.chip_balance = 0;
        this.db.updatePlayerChips(player.player_id, 0);
        break;
        
      default:
        return { success: false, error: 'Invalid action' };
    }
    
    this.saveGameState();
    return { success: true, action, state: this.getPublicState() };
  }
  
  // Advance to next player
  nextTurn() {
    const activePlayers = this.getActivePlayers();
    if (activePlayers.length <= 1) {
      return this.endHand();
    }
    
    // Check if betting is complete
    if (this.isBettingComplete()) {
      return this.nextStage();
    }
    
    // Move to next player
    const currentIndex = activePlayers.findIndex(p => p.seat_number === this.state.currentTurn);
    let nextIndex = (currentIndex + 1) % activePlayers.length;
    
    // Skip players who are all-in or folded
    let attempts = 0;
    while (attempts < activePlayers.length) {
      const nextPlayer = activePlayers[nextIndex];
      if (nextPlayer.status === 'seated' && nextPlayer.chip_balance > 0) {
        break;
      }
      nextIndex = (nextIndex + 1) % activePlayers.length;
      attempts++;
    }
    
    this.state.currentTurn = activePlayers[nextIndex].seat_number;
    this.saveGameState();
    return this.getPublicState();
  }
  
  // Check if betting round is complete
  isBettingComplete() {
    const activePlayers = this.getActivePlayers();
    if (activePlayers.length < 2) return true;
    
    // Check if all active players have matched the current bet
    for (const player of activePlayers) {
      const playerBet = this.state.bets[player.seat_number] || 0;
      if (playerBet < this.state.currentBet && player.chip_balance > 0) {
        return false;
      }
    }
    
    // All players must have acted (except those all-in)
    if (this.state.lastAggressor === -1) return false;
    
    // Check if we're back to the last aggressor
    const currentIndex = activePlayers.findIndex(p => p.seat_number === this.state.currentTurn);
    const lastIndex = activePlayers.findIndex(p => p.seat_number === this.state.lastAggressor);
    if (currentIndex !== lastIndex) return false;
    
    return true;
  }
  
  // Advance to next stage
  nextStage() {
    const currentIndex = STAGES.indexOf(this.state.roundStage);
    
    if (currentIndex < STAGES.length - 2) { // Not in showdown
      this.state.roundStage = STAGES[currentIndex + 1];
      
      // Deal community cards for the new stage
      if (this.state.roundStage !== 'preflop') {
        this.dealCommunityCards();
      }
      
      // Reset betting for new round
      this.state.currentBet = 0;
      this.state.lastAggressor = -1;
      for (const player of this.state.players) {
        this.state.bets[player.seat_number] = 0;
      }
      
      // Set current turn to first player left of dealer
      this.state.currentTurn = this.rotateSeat(this.state.dealerSeat, this.state.players.length);
      
      this.saveGameState();
      return { stage: this.state.roundStage, state: this.getPublicState() };
    }
    
    // Showdown
    return this.endHand();
  }
  
  // End the hand and determine winner
  endHand() {
    this.state.roundStage = 'showdown';
    
    const activePlayers = this.getActivePlayers();
    const playerHands = [];
    
    for (const player of activePlayers) {
      const holeCards = this.state.hands[player.seat_number].map(s => Card.fromString(s));
      const communityCards = this.state.communityCards.map(s => Card.fromString(s));
      const evaluation = this.evaluator.evaluate(holeCards, communityCards);
      playerHands.push({
        playerId: player.player_id,
        seatNumber: player.seat_number,
        nickname: player.nickname,
        hand: evaluation
      });
    }
    
    // Determine winners
    const winners = this.evaluator.getWinners(playerHands);
    this.state.winner = winners.map(w => w.playerId);
    this.state.showdownResults = playerHands;
    
    // Award pot to winner(s)
    const potPerWinner = Math.floor(this.state.pot / winners.length);
    for (const winner of winners) {
      const player = this.state.players.find(p => p.player_id === winner.playerId);
      if (player) {
        player.chip_balance += potPerWinner;
        this.db.updatePlayerChips(player.player_id, player.chip_balance);
      }
    }
    
    this.saveGameState();
    return { 
      stage: 'showdown', 
      winners: this.state.winner,
      results: playerHands,
      pot: this.state.pot,
      state: this.getPublicState()
    };
  }
  
  // Get public state (hidden information removed)
  getPublicState(forPlayer = null) {
    const publicHands = {};
    
    // Hide hole cards unless showdown or for specific player
    for (const [seat, cards] of Object.entries(this.state.hands)) {
      if (this.state.roundStage === 'showdown') {
        publicHands[seat] = cards;
      } else if (forPlayer) {
        const player = this.state.players.find(p => p.player_id === forPlayer);
        if (player && player.seat_number === parseInt(seat)) {
          publicHands[seat] = cards;
        } else {
          publicHands[seat] = ['back', 'back'];
        }
      } else {
        publicHands[seat] = ['back', 'back'];
      }
    }
    
    return {
      pot: this.state.pot,
      communityCards: this.state.communityCards,
      roundStage: this.state.roundStage,
      currentTurn: this.state.currentTurn,
      dealerSeat: this.state.dealerSeat,
      currentBet: this.state.currentBet,
      bets: this.state.bets,
      hands: publicHands,
      winner: this.state.winner,
      showdownResults: this.state.roundStage === 'showdown' ? this.state.showdownResults : null
    };
  }
  
  // Start turn timer
  startTurnTimer(callback, seconds) {
    this.turnTimeLeft = seconds;
    this.turnTimer = setTimeout(() => {
      callback();
    }, seconds * 1000);
  }
  
  // Cancel turn timer
  cancelTurnTimer() {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
  }
}

module.exports = { PokerGame, STAGES };