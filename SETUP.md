# Setup Guide — Private Hold'em Poker

A real-time multiplayer Texas Hold'em poker app for private games with friends. No real money involved.

---

## Prerequisites

- **Node.js** v20.x LTS (or later)
- **npm** (comes with Node.js)

> **Windows users:** You'll also need the build tools required by `better-sqlite3`. Run this once if you haven't already:
> ```
> npm install -g windows-build-tools
> ```
> Or install the "Desktop development with C++" workload via Visual Studio Installer.

---

## Installation

1. **Clone or download** the project, then open a terminal in the project root.

2. **Install dependencies:**
   ```bash
   npm install
   ```
   This installs Express, WebSocket (`ws`), `better-sqlite3`, and `uuid`.

3. **Verify the data directory exists:**
   The app stores its SQLite database in `data/poker.db`. The folder should already exist, but if not:
   ```bash
   mkdir data
   ```

---

## Running the App

### Start the server

```bash
npm start
```

The server launches on **port 3000** by default. You'll see:

```
╔═══════════════════════════════════════════════════════════╗
║     Private Invite-Only Texas Hold'em Poker            ║
║     Server running on port 3000                         ║
║     Visit http://localhost:3000 to play                  ║
╚═══════════════════════════════════════════════════════════╝
```

### Custom port

Set the `PORT` environment variable:

```bash
# Windows (cmd)
set PORT=8080 & npm start

# Windows (PowerShell)
$env:PORT=8080; npm start

# Linux / macOS
PORT=8080 npm start
```

---

## How to Play

1. Open `http://localhost:3000` in your browser.
2. Enter a nickname and click **Create Table** to host a game.
3. Share the generated **invite code** or **invite link** with friends.
4. Friends open the link (or paste the code on the landing page) and join.
5. The host clicks **Start Game** once enough players have joined (minimum 2).

### Host Controls

- **Start Game** — begins a new hand
- **Add Chips** — give chips to any player
- **Remove Player** — kick a player from the table

---

## Playing Over a Network

To let friends on the same local network connect:

1. Find your machine's local IP (e.g. `192.168.1.42`).
2. Share the URL: `http://192.168.1.42:3000`

To play over the internet, you can:

- Use a tunneling service like [ngrok](https://ngrok.com):
  ```bash
  ngrok http 3000
  ```
- Or deploy to a cloud server (see Deployment section below).

---

## Project Structure

```
poker/
├── server/
│   ├── index.js           # Entry point
│   ├── http-server.js     # Express + WebSocket server
│   ├── game-engine.js     # Core poker logic
│   ├── table-manager.js   # Table lifecycle management
│   ├── card-evaluator.js  # Hand evaluation
│   └── db.js              # SQLite database layer
├── public/
│   ├── index.html         # Landing page
│   ├── lobby.html         # Table lobby
│   ├── table.html         # Poker table view
│   ├── css/style.css      # Styles
│   └── js/
│       ├── app.js         # Client logic
│       └── websocket.js   # WebSocket client
├── data/
│   └── poker.db           # SQLite database (auto-created)
├── package.json
└── SPEC.md                # Full specification
```

---

## Configuration

All game settings are configured per-table at creation time:

| Setting | Default | Description |
|---------|---------|-------------|
| Small Blind | 5 | Small blind amount |
| Big Blind | 10 | Big blind amount |
| Starting Chips | 1000 | Chips each player starts with |
| Turn Timer | 30s | Seconds before auto-fold |
| Allow Spectators | Yes | Whether observers can watch |

---

## Database

The app uses SQLite via `better-sqlite3`. The database file lives at `data/poker.db` and is created automatically on first run.

- Tables inactive for 7+ days are automatically deleted (cleanup runs hourly).
- Sessions expire after 1 hour.
- No manual database setup is required.

To reset all data, stop the server and delete `data/poker.db`. It will be recreated on next start.

---

## Deployment

For a simple production deployment:

1. **Install Node.js** on your server.
2. **Clone the project** and run `npm install`.
3. **Set the port** via environment variable if needed.
4. **Use a process manager** like [PM2](https://pm2.keymetrics.io/) to keep it running:
   ```bash
   npm install -g pm2
   pm2 start server/index.js --name poker
   pm2 save
   ```
5. **Reverse proxy** (optional): Put nginx or Caddy in front for HTTPS and domain routing. Make sure to proxy WebSocket connections:
   ```nginx
   location / {
       proxy_pass http://localhost:3000;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
   }
   ```

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| `better-sqlite3` fails to install | Install C++ build tools (see Prerequisites) |
| Port already in use | Change port with `PORT=xxxx` or stop the other process |
| Can't connect from another device | Check firewall rules allow the port; use your LAN IP, not `localhost` |
| Database locked errors | Make sure only one server instance is running |
| WebSocket disconnects | The app supports auto-reconnection; check network stability |

---

## Tech Stack

- **Runtime:** Node.js
- **Server:** Express.js
- **Real-time:** WebSocket (`ws`)
- **Database:** SQLite (`better-sqlite3`)
- **Frontend:** Vanilla HTML/CSS/JS (no build step required)
