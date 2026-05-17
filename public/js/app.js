// App utilities and helper functions

// Utility to format time
function formatTime(timestamp) {
  const date = new Date(timestamp);
  return date.toLocaleTimeString();
}

// Utility to format chips
function formatChips(amount) {
  return amount.toLocaleString();
}

// Card helpers
function getSuitSymbol(suit) {
  const symbols = {
    hearts: '♥',
    diamonds: '♦',
    clubs: '♣',
    spades: '♠'
  };
  return symbols[suit] || '';
}

function getCardColor(suit) {
  return (suit === 'hearts' || suit === 'diamonds') ? '#C41E3A' : '#1a1a2e';
}

// Local storage helpers
function setItem(key, value) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch (e) {
    console.warn('Storage not available');
  }
}

function getItem(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

// Check if mobile
function isMobile() {
  return window.innerWidth < 768;
}

// Debounce utility
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// Export for use in other scripts
window.AppHelpers = {
  formatTime,
  formatChips,
  getSuitSymbol,
  getCardColor,
  setItem,
  getItem,
  isMobile,
  debounce
};