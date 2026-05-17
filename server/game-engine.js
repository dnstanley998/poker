// Game Engine - Core Texas Hold'em logic
const { v4: uuidv4 } = require('uuid');
const { HandEvaluator, Card } = require('./card-evaluator');

const STAGES = ['preflop', 'flop', 'turn', 'river', 'showdown'];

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
      winner: null,
      actedThisRound: new Set(), // tracks who has acted in current betting round
      smallBlindSeat: -1,
      bigBlindSeat: -1
    };
    this.turnTimer = null;
    this.turnTimeLeft = 0;
    this.turnTimeLimit = 30;
  }

  // Initialize a new hand
  initializeHand(players, smallBlind, bigBlind) {
    this.state.players = players.map(p => ({ ...p }));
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
    this.state.actedThisRound = new Set();
    this.state.roundStage = 'preflop';

    for (const player of this.state.players) {
      this.state.bets[player.seat_number] = 0;
      // Reset folded players back to seated for new hand
      if (player.status === 'folded') {
        player.status = 'seated';
      }
    }

    // Rotate dealer from last stored position
    const savedState = this.db.getGameState(this.tableId);
    const lastDealer = savedState ? savedState.dealer_seat : 0;
    this.state.dealerSeat = this.getNextActiveSeat(lastDealer, this.state.players);

    // Determine blind seats
    const activePlayers = this.getActivePlayers();
    const dealerIndex = activePlayers.findIndex(p => p.seat_number === this.state.dealerSeat);

    const sbIndex = (dealerIndex + 1) % activePlayers.length;
    const bbIndex = (dealerIndex + 2) % activePlayers.length;

    this.state.smallBlindSeat = activePlayers[sbIndex].seat_number;
    this.state.bigBlindSeat = activePlayers[bbIndex].seat_number;

    // Post blinds
    this._postBlind(activePlayers[sbIndex], smallBlind);
    this._postBlind(activePlayers[bbIndex], bigBlind);
    this.state.currentBet = bigBlind;

    // First to act preflop is UTG (after big blind)
    const utgIndex = (bbIndex + 1) % activePlayers.length;
    this.state.currentTurn = activePlayers[utgIndex].seat_number;

    // Big blind has option — mark SB as having acted, BB has not yet acted
    this.state.actedThisRound.add(activePlayers[sbIndex].seat_number);
    this.state.lastAggressor = activePlayers[bbIndex].seat_number;

    this.saveGameState();
  }

  // Internal: post a forced blind bet
  _postBlind(player, amount) {
    const actual = Math.min(amount, player.chip_balance);
    this.state.bets[player.seat_number] = (this.state.bets[player.seat_number] || 0) + actual;
    this.state.pot += actual;
    player.chip_balance -= actual;
    this.db.updatePlayerChips(player.player_id, player.chip_balance);
  }

  // Deal hole cards — returns map of seatNumber -> [card, card]
  dealHoleCards() {
    const hands = {};
    for (const player of this.state.players) {
      if (player.status !== 'seated' && player.status !== 'folded') continue;
      const holeCards = [
        this.evaluator.deal(this.state.deck, 1)[0],
        this.evaluator.deal(this.state.deck, 1)[0]
      ];
      hands[player.seat_number] = holeCards;
      this.state.hands[player.seat_number] = holeCards.map(c => c.toString());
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

  // Get next active seat after a given seat
  getNextActiveSeat(fromSeat, players) {
    const active = (players || this.state.players).filter(p => p.status === 'seated' && p.chip_balance > 0);
    if (!active.length) return fromSeat;
    // Find first seat with number > fromSeat, wrapping around
    const sorted = active.slice().sort((a, b) => a.seat_number - b.seat_number);
    const next = sorted.find(p => p.seat_number > fromSeat);
    return next ? next.seat_number : sorted[0].seat_number;
  }

  // Get players still in the hand (not folded, have chips or are all-in)
  getActivePlayers() {
    return this.state.players.filter(p =>
      (p.status === 'seated' || p.status === 'allin') && p.chip_balance >= 0
    ).sort((a, b) => a.seat_number - b.seat_number);
  }

  // Get players who can still act (not folded, not all-in, have chips)
  getActablePlayers() {
    return this.state.players.filter(p =>
      p.status === 'seated' && p.chip_balance > 0
    ).sort((a, b) => a.seat_number - b.seat_number);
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
    this.cancelTurnTimer();

    switch (action) {
      case 'fold':
        player.status = 'folded';
        this.db.updatePlayerStatus(player.player_id, 'folded');
        this.state.actedThisRound.add(player.seat_number);
        break;

      case 'check':
        if (this.state.currentBet > (this.state.bets[player.seat_number] || 0)) {
          return { success: false, error: 'Cannot check — must call or raise' };
        }
        this.state.actedThisRound.add(player.seat_number);
        break;

      case 'call': {
        const toCall = this.state.currentBet - (this.state.bets[player.seat_number] || 0);
        if (toCall <= 0) {
          return { success: false, error: 'Nothing to call' };
        }
        const actual = Math.min(toCall, player.chip_balance);
        this.state.bets[player.seat_number] = (this.state.bets[player.seat_number] || 0) + actual;
        this.state.pot += actual;
        player.chip_balance -= actual;
        if (player.chip_balance === 0) {
          player.status = 'allin';
          this.db.updatePlayerStatus(player.player_id, 'allin');
        }
        this.db.updatePlayerChips(player.player_id, player.chip_balance);
        this.state.actedThisRound.add(player.seat_number);
        break;
      }

      case 'raise':
      case 'bet': {
        // amount = total bet size (not additional)
        const totalBet = Math.max(amount || this.state.currentBet * 2, this.state.currentBet + 1);
        const myCurrentBet = this.state.bets[player.seat_number] || 0;
        const additional = totalBet - myCurrentBet;
        if (additional > player.chip_balance) {
          return { success: false, error: 'Not enough chips — use all-in' };
        }
        this.state.bets[player.seat_number] = totalBet;
        this.state.pot += additional;
        player.chip_balance -= additional;
        this.state.currentBet = totalBet;
        this.state.lastAggressor = player.seat_number;
        this.state.actedThisRound = new Set([player.seat_number]); // everyone else must act again
        this.db.updatePlayerChips(player.player_id, player.chip_balance);
        break;
      }

      case 'all_in': {
        const allInAdditional = player.chip_balance;
        const newTotal = (this.state.bets[player.seat_number] || 0) + allInAdditional;
        this.state.bets[player.seat_number] = newTotal;
        this.state.pot += allInAdditional;
        if (newTotal > this.state.currentBet) {
          this.state.currentBet = newTotal;
          this.state.lastAggressor = player.seat_number;
          this.state.actedThisRound = new Set([player.seat_number]);
        } else {
          this.state.actedThisRound.add(player.seat_number);
        }
        player.chip_balance = 0;
        player.status = 'allin';
        this.db.updatePlayerStatus(player.player_id, 'allin');
        this.db.updatePlayerChips(player.player_id, 0);
        break;
      }

      default:
        return { success: false, error: 'Invalid action' };
    }

    this.saveGameState();

    // Advance turn
    const advancement = this._advanceTurn();
    return { success: true, action, ...advancement };
  }

  // Advance to next player or next stage
  _advanceTurn() {
    const nonFolded = this.state.players.filter(p => p.status !== 'folded');

    // Only one player left — they win
    if (nonFolded.length === 1) {
      return this.endHand(true);
    }

    // Check if betting is complete
    if (this._isBettingComplete()) {
      return this.nextStage();
    }

    // Move to next actable player
    const actable = this.getActablePlayers();
    if (actable.length === 0) {
      // Everyone is all-in, run out the board
      return this.nextStage();
    }

    const currentIndex = actable.findIndex(p => p.seat_number === this.state.currentTurn);
    let nextIndex = (currentIndex + 1) % actable.length;

    // Skip players who have already acted and matched the bet (shouldn't happen but safety)
    let attempts = 0;
    while (attempts < actable.length) {
      const candidate = actable[nextIndex];
      const hasActed = this.state.actedThisRound.has(candidate.seat_number);
      const hasMatched = (this.state.bets[candidate.seat_number] || 0) >= this.state.currentBet;
      if (!hasActed || !hasMatched) break;
      nextIndex = (nextIndex + 1) % actable.length;
      attempts++;
    }

    this.state.currentTurn = actable[nextIndex].seat_number;
    this.saveGameState();
    return { stage: this.state.roundStage, state: this.getPublicState() };
  }

  // Check if the current betting round is complete
  _isBettingComplete() {
    const actable = this.getActablePlayers();
    if (actable.length === 0) return true;

    for (const player of actable) {
      const hasActed = this.state.actedThisRound.has(player.seat_number);
      const hasMatched = (this.state.bets[player.seat_number] || 0) >= this.state.currentBet;
      if (!hasActed || !hasMatched) return false;
    }
    return true;
  }

  // Advance to next stage
  nextStage() {
    const currentIndex = STAGES.indexOf(this.state.roundStage);

    if (currentIndex >= STAGES.length - 2) {
      return this.endHand(false);
    }

    this.state.roundStage = STAGES[currentIndex + 1];

    if (this.state.roundStage === 'showdown') {
      return this.endHand(false);
    }

    // Deal community cards
    this.dealCommunityCards();

    // Reset betting for new round
    this.state.currentBet = 0;
    this.state.lastAggressor = -1;
    this.state.actedThisRound = new Set();
    for (const player of this.state.players) {
      this.state.bets[player.seat_number] = 0;
    }

    // First to act post-flop: first active player left of dealer
    const actable = this.getActablePlayers();
    if (actable.length === 0) {
      return this.endHand(false);
    }

    // Find first actable player after dealer
    const afterDealer = actable.filter(p => p.seat_number > this.state.dealerSeat);
    this.state.currentTurn = afterDealer.length > 0
      ? afterDealer[0].seat_number
      : actable[0].seat_number;

    this.saveGameState();
    return { stage: this.state.roundStage, state: this.getPublicState() };
  }

  // End the hand and determine winner(s)
  endHand(runnerWin = false) {
    this.state.roundStage = 'showdown';
    this.cancelTurnTimer();

    const nonFolded = this.state.players.filter(p => p.status !== 'folded');

    // If only one player remains (everyone else folded)
    if (runnerWin && nonFolded.length === 1) {
      const winner = nonFolded[0];
      winner.chip_balance += this.state.pot;
      this.db.updatePlayerChips(winner.player_id, winner.chip_balance);
      this.state.winner = [winner.player_id];
      this.state.showdownResults = [{
        playerId: winner.player_id,
        seatNumber: winner.seat_number,
        nickname: winner.nickname,
        hand: null,
        won: true
      }];
      this.saveGameState();
      return {
        stage: 'showdown',
        winners: this.state.winner,
        results: this.state.showdownResults,
        pot: this.state.pot,
        state: this.getPublicState()
      };
    }

    // Run out remaining community cards if needed
    while (this.state.communityCards.length < 5) {
      const card = this.evaluator.deal(this.state.deck, 1)[0];
      if (card) this.state.communityCards.push(card.toString());
    }

    // Evaluate hands
    const playerHands = [];
    for (const player of nonFolded) {
      const holeCards = (this.state.hands[player.seat_number] || []).map(s => Card.fromString(s));
      const communityCards = this.state.communityCards.map(s => Card.fromString(s));
      if (holeCards.length < 2) continue;
      const evaluation = this.evaluator.evaluate(holeCards, communityCards);
      playerHands.push({
        playerId: player.player_id,
        seatNumber: player.seat_number,
        nickname: player.nickname,
        hand: evaluation
      });
    }

    // Calculate side pots and award chips
    this._awardPots(playerHands);

    this.state.winner = playerHands
      .filter(ph => {
        const p = this.state.players.find(pl => pl.player_id === ph.playerId);
        return p && p._wonAmount > 0;
      })
      .map(ph => ph.playerId);

    this.state.showdownResults = playerHands;
    this.saveGameState();

    return {
      stage: 'showdown',
      winners: this.state.winner,
      results: playerHands,
      pot: this.state.pot,
      state: this.getPublicState()
    };
  }

  // Award pots correctly, handling side pots for all-in players
  _awardPots(playerHands) {
    // Build contribution map: how much each seat put in total
    const contributions = {};
    for (const player of this.state.players) {
      contributions[player.seat_number] = this.state.bets[player.seat_number] || 0;
    }

    // Reset won amounts
    for (const player of this.state.players) {
      player._wonAmount = 0;
    }

    // Sort eligible players by their contribution (all-in players cap side pots)
    const eligible = playerHands.slice().sort((a, b) => {
      return (contributions[a.seatNumber] || 0) - (contributions[b.seatNumber] || 0);
    });

    let remaining = { ...contributions };
    let processedSeats = new Set();

    for (const ph of eligible) {
      if (processedSeats.has(ph.seatNumber)) continue;
      const cap = contributions[ph.seatNumber] || 0;
      if (cap === 0) continue;

      // Build this side pot: each player contributes up to `cap`
      let potSize = 0;
      const potContributors = [];

      for (const player of this.state.players) {
        const contrib = Math.min(remaining[player.seat_number] || 0, cap);
        potSize += contrib;
        remaining[player.seat_number] = (remaining[player.seat_number] || 0) - contrib;
        if (contrib > 0) potContributors.push(player.seat_number);
      }

      // Find winners eligible for this pot (must be in playerHands and contributed)
      const potEligible = playerHands.filter(p => potContributors.includes(p.seatNumber));
      const winners = this.evaluator.getWinners(potEligible);
      const share = Math.floor(potSize / winners.length);
      let remainder = potSize - share * winners.length;

      for (const winner of winners) {
        const player = this.state.players.find(p => p.player_id === winner.playerId);
        if (player) {
          player.chip_balance += share;
          player._wonAmount = (player._wonAmount || 0) + share;
          this.db.updatePlayerChips(player.player_id, player.chip_balance);
        }
      }

      // Give remainder chip to first winner (standard poker rule)
      if (remainder > 0 && winners.length > 0) {
        const firstWinner = this.state.players.find(p => p.player_id === winners[0].playerId);
        if (firstWinner) {
          firstWinner.chip_balance += remainder;
          firstWinner._wonAmount += remainder;
          this.db.updatePlayerChips(firstWinner.player_id, firstWinner.chip_balance);
        }
      }

      processedSeats.add(ph.seatNumber);
    }
  }

  // Get public state (hidden information removed)
  getPublicState(forPlayer = null) {
    const publicHands = {};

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
      sidePots: this.state.sidePots,
      communityCards: this.state.communityCards,
      roundStage: this.state.roundStage,
      currentTurn: this.state.currentTurn,
      dealerSeat: this.state.dealerSeat,
      smallBlindSeat: this.state.smallBlindSeat,
      bigBlindSeat: this.state.bigBlindSeat,
      currentBet: this.state.currentBet,
      bets: this.state.bets,
      hands: publicHands,
      winner: this.state.winner,
      showdownResults: this.state.roundStage === 'showdown' ? this.state.showdownResults : null
    };
  }

  // Start turn timer — calls callback when time expires
  startTurnTimer(callback, seconds) {
    this.cancelTurnTimer();
    this.turnTimeLeft = seconds;
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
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
