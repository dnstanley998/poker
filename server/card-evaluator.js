// Card evaluator for Texas Hold'em
// Evaluates 7-card hands (2 hole cards + 5 community cards) and returns the best 5-card hand

const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_VALUES = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  'J': 11, 'Q': 12, 'K': 13, 'A': 14
};

// Hand rankings (higher is better)
const HAND_RANKINGS = {
  'high_card': 0,
  'pair': 1,
  'two_pair': 2,
  'three_of_a_kind': 3,
  'straight': 4,
  'flush': 5,
  'full_house': 6,
  'four_of_a_kind': 7,
  'straight_flush': 8,
  'royal_flush': 9
};

class Card {
  constructor(rank, suit) {
    this.rank = rank;
    this.suit = suit;
    this.value = RANK_VALUES[rank];
  }
  
  toString() {
    return this.rank + '_' + this.suit;
  }
  
  static fromString(str) {
    const parts = str.split('_');
    const rank = parts[0];
    const suit = parts.slice(1).join('_');
    return new Card(rank, suit);
  }
}

class HandEvaluator {
  constructor() {
    this.deck = this.createDeck();
  }
  
  createDeck() {
    const deck = [];
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push(new Card(rank, suit));
      }
    }
    return deck;
  }
  
  shuffle(cards) {
    const shuffled = [...cards];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }
  
  deal(cards, count) {
    return cards.splice(0, count);
  }
  
  // Evaluate a 7-card hand and return the best 5-card hand
  evaluate(holeCards, communityCards) {
    const allCards = holeCards.concat(communityCards);
    const combinations = this.getCombinations(allCards, 5);
    
    let bestHand = null;
    let bestRanking = -1;
    let bestTieBreakers = [];
    
    for (const combo of combinations) {
      const evaluation = this.evaluate5CardHand(combo);
      if (evaluation.ranking > bestRanking || 
          (evaluation.ranking === bestRanking && this.compareTieBreakers(evaluation.tieBreakers, bestTieBreakers) > 0)) {
        bestHand = combo;
        bestRanking = evaluation.ranking;
        bestTieBreakers = evaluation.tieBreakers;
      }
    }
    
    return {
      hand: bestHand,
      ranking: bestRanking,
      rankingName: this.getRankingName(bestRanking),
      tieBreakers: bestTieBreakers
    };
  }
  
  // Get all 5-card combinations from 7 cards
  getCombinations(cards, k) {
    const combinations = [];
    const n = cards.length;
    
    function generate(start, current) {
      if (current.length === k) {
        combinations.push(current.slice());
        return;
      }
      for (let i = start; i < n; i++) {
        current.push(cards[i]);
        generate(i + 1, current);
        current.pop();
      }
    }
    
    generate(0, []);
    return combinations;
  }
  
  // Evaluate a 5-card hand
  evaluate5CardHand(cards) {
    // Sort by value descending
    const sorted = cards.slice().sort((a, b) => b.value - a.value);
    
    // Check for straight flush
    const flushResult = this.checkFlush(sorted);
    if (flushResult) {
      const straightResult = this.checkStraight(flushResult.cards);
      if (straightResult) {
        if (straightResult.highest === 14) {
          return { ranking: HAND_RANKINGS['royal_flush'], tieBreakers: [14], hand: sorted };
        }
        return { ranking: HAND_RANKINGS['straight_flush'], tieBreakers: [straightResult.highest], hand: sorted };
      }
    }
    
    // Check for four of a kind
    const fourOfAKind = this.checkFourOfAKind(sorted);
    if (fourOfAKind) {
      return { ranking: HAND_RANKINGS['four_of_a_kind'], tieBreakers: [fourOfAKind.value, fourOfAKind.kickers[0]], hand: sorted };
    }
    
    // Check for full house
    const fullHouse = this.checkFullHouse(sorted);
    if (fullHouse) {
      return { ranking: HAND_RANKINGS['full_house'], tieBreakers: [fullHouse.threeValue, fullHouse.twoValue], hand: sorted };
    }
    
    // Check for flush
    if (flushResult) {
      return { ranking: HAND_RANKINGS['flush'], tieBreakers: flushResult.kickers, hand: sorted };
    }
    
    // Check for straight
    const straightResult2 = this.checkStraight(sorted);
    if (straightResult2) {
      return { ranking: HAND_RANKINGS['straight'], tieBreakers: [straightResult2.highest], hand: sorted };
    }
    
    // Check for three of a kind
    const threeOfAKind = this.checkThreeOfAKind(sorted);
    if (threeOfAKind) {
      return { ranking: HAND_RANKINGS['three_of_a_kind'], tieBreakers: [threeOfAKind.value, threeOfAKind.kickers[0], threeOfAKind.kickers[1]], hand: sorted };
    }
    
    // Check for two pair
    const twoPair = this.checkTwoPair(sorted);
    if (twoPair) {
      return { ranking: HAND_RANKINGS['two_pair'], tieBreakers: [twoPair.highPair, twoPair.lowPair, twoPair.kicker], hand: sorted };
    }
    
    // Check for pair
    const pair = this.checkPair(sorted);
    if (pair) {
      return { ranking: HAND_RANKINGS['pair'], tieBreakers: [pair.value, pair.kickers[0], pair.kickers[1], pair.kickers[2]], hand: sorted };
    }
    
    // High card
    return { ranking: HAND_RANKINGS['high_card'], tieBreakers: sorted.map(c => c.value), hand: sorted };
  }
  
  checkFlush(cards) {
    const suits = {};
    for (const card of cards) {
      if (!suits[card.suit]) suits[card.suit] = [];
      suits[card.suit].push(card);
    }
    
    for (const suitCards of Object.values(suits)) {
      if (suitCards.length >= 5) {
        const kickers = suitCards.slice().sort((a, b) => b.value - a.value).slice(0, 5).map(c => c.value);
        return { cards: suitCards, kickers };
      }
    }
    return null;
  }
  
  checkStraight(cards) {
    const values = cards.slice().sort((a, b) => b.value - a.value).map(c => c.value);
    const uniqueValues = [...new Set(values)];
    
    // Check for ace-low straight (A-2-3-4-5)
    if (uniqueValues.includes(14) && uniqueValues.includes(2) && uniqueValues.includes(3) && uniqueValues.includes(4) && uniqueValues.includes(5)) {
      return { highest: 5 };
    }
    
    // Check regular straights
    let streak = 1;
    let highest = uniqueValues[0];
    for (let i = 1; i < uniqueValues.length; i++) {
      if (uniqueValues[i] === uniqueValues[i - 1] - 1) {
        streak++;
        if (streak === 5) {
          return { highest: uniqueValues[i - 1] };
        }
      } else {
        streak = 1;
        highest = uniqueValues[i];
      }
    }
    
    return null;
  }
  
  checkFourOfAKind(cards) {
    const counts = {};
    for (const card of cards) {
      counts[card.value] = (counts[card.value] || 0) + 1;
    }
    
    for (const value of Object.keys(counts)) {
      if (counts[value] === 4) {
        const kickers = cards.filter(c => c.value !== parseInt(value))
          .sort((a, b) => b.value - a.value)
          .slice(0, 1)
          .map(c => c.value);
        return { value: parseInt(value), kickers };
      }
    }
    return null;
  }
  
  checkFullHouse(cards) {
    const counts = {};
    for (const card of cards) {
      counts[card.value] = (counts[card.value] || 0) + 1;
    }
    
    let threeValue = null;
    let twoValue = null;
    
    for (const value of Object.keys(counts)) {
      if (counts[value] === 3) {
        threeValue = parseInt(value);
      } else if (counts[value] === 2) {
        twoValue = parseInt(value);
      }
    }
    
    if (threeValue && twoValue) {
      return { threeValue, twoValue };
    }
    return null;
  }
  
  checkThreeOfAKind(cards) {
    const counts = {};
    for (const card of cards) {
      counts[card.value] = (counts[card.value] || 0) + 1;
    }
    
    for (const value of Object.keys(counts)) {
      if (counts[value] === 3) {
        const kickers = cards.filter(c => c.value !== parseInt(value))
          .sort((a, b) => b.value - a.value)
          .slice(0, 2)
          .map(c => c.value);
        return { value: parseInt(value), kickers };
      }
    }
    return null;
  }
  
  checkTwoPair(cards) {
    const counts = {};
    for (const card of cards) {
      counts[card.value] = (counts[card.value] || 0) + 1;
    }
    
    const pairs = [];
    for (const value of Object.keys(counts)) {
      if (counts[value] >= 2) {
        pairs.push(parseInt(value));
      }
    }
    
    if (pairs.length >= 2) {
      pairs.sort((a, b) => b - a);
      const kicker = cards.filter(c => c.value !== pairs[0] && c.value !== pairs[1])
        .sort((a, b) => b.value - a.value)[0];
      return { highPair: pairs[0], lowPair: pairs[1], kicker: kicker ? kicker.value : 0 };
    }
    return null;
  }
  
  checkPair(cards) {
    const counts = {};
    for (const card of cards) {
      counts[card.value] = (counts[card.value] || 0) + 1;
    }
    
    for (const value of Object.keys(counts)) {
      if (counts[value] >= 2) {
        const kickers = cards.filter(c => c.value !== parseInt(value))
          .sort((a, b) => b.value - a.value)
          .slice(0, 3)
          .map(c => c.value);
        return { value: parseInt(value), kickers };
      }
    }
    return null;
  }
  
  getRankingName(ranking) {
    const names = {};
    for (const name of Object.keys(HAND_RANKINGS)) {
      names[HAND_RANKINGS[name]] = name;
    }
    return names[ranking] || 'unknown';
  }
  
  compareTieBreakers(a, b) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        return a[i] - b[i];
      }
    }
    return 0;
  }
  
  // Compare two hands - returns 1 if hand1 wins, -1 if hand2 wins, 0 if tie
  compareHands(hand1, hand2) {
    if (hand1.ranking > hand2.ranking) return 1;
    if (hand1.ranking < hand2.ranking) return -1;
    return this.compareTieBreakers(hand1.tieBreakers, hand2.tieBreakers);
  }
  
  // Determine winners among multiple players
  getWinners(playerHands) {
    const sorted = playerHands.slice().sort((a, b) => this.compareHands(b.hand, a.hand));
    const bestHand = sorted[0].hand;
    return sorted.filter(p => this.compareHands(p.hand, bestHand) === 0);
  }
}

module.exports = { HandEvaluator, Card, SUITS, RANKS, RANK_VALUES, HAND_RANKINGS };