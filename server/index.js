// Entry point - Start the poker server
const { server } = require('./http-server');

const PORT = process.env.PORT || 3000;

console.log(`
╔═══════════════════════════════════════════════════════════╗
║     Private Invite-Only Texas Hold'em Poker            ║
║     Server running on port ${PORT}                         ║
║     Visit http://localhost:${PORT} to play                  ║
╚═══════════════════════════════════════════════════════════╝
`);