# Private Invite-Only Texas Hold'em Poker Application - Implementation Specification

## 1. Project Overview

**Project Name:** Private Hold'em Poker
**Project Type:** Real-time multiplayer web application
**Core Functionality:** Invite-only Texas Hold'em No Limit poker platform with host-controlled tables, chip management, and real-time gameplay
**Target Users:** Private groups of friends wanting to play poker without real money

---

## 2. Technical Architecture

### 2.1 Technology Stack

| Layer | Technology | Version |
|-------|------------|---------|
| Runtime | Node.js | 20.x LTS |
| Web Server | Express.js | 4.x |
| Real-time | ws (WebSocket) | 8.x |
| Database | better-sqlite3 | 9.x |
| Frontend | Vanilla JS + HTML5 | - |
| Styling | Custom CSS | - |

### 2.2 Project Structure

```
/workspace/project
├── package.json
├── server/
│   ├── index.js           # Entry point
│   ├── http-server.js     # Express + WS server
│   ├── game-engine.js     # Core poker logic
│   ├── table-manager.js    # Table lifecycle
│   ├── session-manager.js # Authentication/sessions
│   ├── credit-manager.js # Chip management
│   ├── chat-service.js     # Chat functionality
│   ├── card-evaluator.js  # Hand evaluation
│   └── db.js              # Database layer
├── public/
│   ├── index.html          # Landing page
│   ├── lobby.html         # Table lobby
│   ├── table.html         # Poker table view
│   ├── css/
│   │   └── style.css      # Global styles
│   └── js/
│       ├── app.js         # Main client logic
│       ├── ui.js          # UI rendering
│       └── websocket.js  # WebSocket client
└── data/
    └── poker.db           # SQLite database
```

### 2.3 Database Schema

```sql
-- Users table
CREATE TABLE users (
    user_id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    role TEXT DEFAULT 'player',
    created_at INTEGER NOT NULL
);

-- Tables table
CREATE TABLE tables (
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
CREATE TABLE players (
    player_id TEXT PRIMARY KEY,
    table_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    seat_number INTEGER,
    chip_balance INTEGER DEFAULT 1000,
    status TEXT DEFAULT 'seated',
    connected INTEGER DEFAULT 1,
    FOREIGN KEY (table_id) REFERENCES tables(table_id),
    FOREIGN KEY (user_id) REFERENCES users(user_id)
);

-- Game state table
CREATE TABLE game_state (
    table_id TEXT PRIMARY KEY,
    deck TEXT,
    community_cards TEXT,
    pot INTEGER DEFAULT 0,
    current_turn INTEGER,
    round_stage TEXT DEFAULT 'preflop',
    dealer_seat INTEGER DEFAULT 0,
    FOREIGN KEY (table_id) REFERENCES tables(table_id)
);

-- Transactions table
CREATE TABLE transactions (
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
CREATE TABLE chat_messages (
    message_id TEXT PRIMARY KEY,
    table_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    message TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    FOREIGN KEY (table_id) REFERENCES tables(table_id),
    FOREIGN KEY (sender_id) REFERENCES users(user_id)
);
```

---

## 3. UI/UX Specification

### 3.1 Color Palette

| Role | Color | Hex |
|------|-------|-----|
| Primary (felt green) | Poker table felt | #2D5A27 |
| Primary dark | Dark felt | #1E3D1A |
| Secondary | Gold accents | #D4AF37 |
| Background | Dark charcoal | #1A1A2E |
| Surface | Card table | #16213E |
| Text primary | Cream white | #F5F5DC |
| Text secondary | Muted gold | #B8B8A0 |
| Accent | Poker red | #C41E3A |
| Success | Bet green | #4CAF50 |
| Error | Fold red | #E74C3C |
| Player seat active | Lime | #32CD32 |
| Player seat empty | Gray | #4A4A5A |

### 3.2 Typography

| Element | Font | Size | Weight |
|---------|------|------|--------|
| Headings | "Playfair Display", serif | 28-36px | 700 |
| Body text | "Source Sans Pro", sans-serif | 14-16px | 400 |
| Buttons | "Source Sans Pro", sans-serif | 14px | 600 |
| Cards | monospace | 24px | 700 |
| Chat | "Source Sans Pro", sans-serif | 13px | 400 |

### 3.3 Layout

#### Landing Page (index.html)
- Centered card with logo
- Nickname input field
- Two action buttons: "Create Table" and "Join Table"
- Join code input (shown when Join clicked)
- Invite link display after creation

#### Lobby Page (lobby.html)
- Header: Table name, invite code, invite link button
- Player list with seats, nicknames, chip counts
- "Start Game" button (host only)
- "Add Chips" button (host only)
- "Leave Table" button
- Spectator section

#### Table View (table.html)
- Full table felt background
- Community cards center (flop, turn, river display)
- Pot display above community cards
- 9 player seats arranged around table (clockwise)
- Action buttons (bottom): Fold, Check, Call, Raise, All-in
- Raise amount slider/input
- Chat panel (right side)
- Player info bars below seats

### 3.4 Responsive Breakpoints

| Breakpoint | Width | Adjustments |
|------------|-------|-------------|
| Desktop | ≥1024px | Full layout, side chat |
| Tablet | 768-1023px | Condensed layout |
| Mobile | <768px | Stacked layout, collapsible chat |

### 3.5 Component States

**Buttons:**
- Default: Gold background, dark text
- Hover: Lighter gold, slight scale
- Active: Darker gold, pressed effect
- Disabled: Gray, 50% opacity

**Cards:**
- Face down: Blue patterned back
- Face up: White with suit/rank
- Empty slot: Dashed border

---

## 4. Functionality Specification

### 4.1 WebSocket Protocol

**Client → Server Messages:**
```javascript
{ type: "JOIN_TABLE", payload: { tableId, inviteCode, nickname } }
{ type: "CREATE_TABLE", payload: { nickname, settings } }
{ type: "PLAYER_ACTION", payload: { action, amount } }
{ type: "REQUEST_CREDITS", payload: { amount } }
{ type: "SEND_CHAT", payload: { message } }
{ type: "RECONNECT", payload: { tableId, userId, token } }
{ type: "START_GAME" }
{ type: "ADD_CREDITS", payload: { playerId, amount } }
{ type: "REMOVE_PLAYER", payload: { playerId } }
```

**Server → Client Messages:**
```javascript
{ type: "TABLE_STATE_UPDATE", payload: { ...state } }
{ type: "CARDS_DEALT", payload: { hands, communityCards } }
{ type: "PLAYER_TURN", payload: { playerId, timeLeft } }
{ type: "GAME_EVENT", payload: { event, data } }
{ type: "CHAT_MESSAGE", payload: { sender, message, timestamp } }
{ type: "CREDIT_UPDATE", payload: { playerId, balance } }
{ type: "ERROR", payload: { message } }
{ type: "INVITE_CREATED", payload: { tableId, inviteCode, inviteLink } }
```

### 4.2 Game Flow

**Texas Hold'em Round:**
1. Pre-flop: Each player dealt 2 hole cards
2. Flop: 3 community cards revealed
3. Turn: 4th community card
4. River: 5th community card
5. Showdown: Hands evaluated, winner determined

**Betting Actions:**
- Fold: Player folds, loses hand
- Check: No bet, passes to next
- Call: Match highest bet
- Raise: Increase bet
- All-in: Bet all chips

### 4.3 Table Management

**Host Controls:**
- Create/delete table
- Add/remove player chips
- Start/stop game
- Remove players/spectators
- Modify table settings

**Turn Timer:**
- Default: 30 seconds
- Auto-fold on timeout
- Visual countdown

### 4.4 Reconnection

- Token-based reconnection
- 60-second disconnect timeout
- Preserve seat during timeout
- Auto-fold after timeout

---

## 5. Security Requirements

### 5.1 Implemented Security Measures

1. **Server-Authoritative Game:** All game logic runs server-side
2. **Input Validation:** All WebSocket messages validated
3. **Rate Limiting:** Max 10 actions per second per connection
4. **Hidden Card Protection:** Hole cards never sent to other clients
5. **Session Tokens:** UUID tokens for reconnection
6. **No Global Wallets:** Table-level chips only, no withdrawable value

---

## 6. Acceptance Criteria

### 6.1 Core Features

- [ ] Users can create a table with unique invite code
- [ ] Users can join via invite code/link
- [ ] Host can manage player chips
- [ ] Full Texas Hold'em round plays correctly
- [ ] Hand evaluation works correctly
- [ ] Chat messages broadcast in real-time
- [ ] Spectators can view (cannot play)
- [ ] Reconnection restores player state
- [ ] Table deletes after 7 days inactivity

### 6.2 UI/UX

- [ ] Landing page loads with create/join options
- [ ] Lobby shows player list and controls
- [ ] Table view shows all game elements
- [ ] Responsive on mobile devices
- [ ] Cards display correctly (face up/down)
- [ ] Action buttons work properly
- [ ] Chat panel updates in real-time

### 6.3 Technical

- [ ] WebSocket connections stable
- [ ] No desync between server and clients
- [ ] Database persists state correctly
- [ ] Server restarts gracefully

---

## 7. Implementation Notes

### 7.1 Hand Evaluation

Use simplified 7-card evaluator:
1. Each player has 2 hole cards + 5 community cards = 7 cards
2. Generate all 5-card combinations
3. Evaluate best 5-card hand
4. Hand rankings: Royal flush > Straight flush > Four of a kind > Full house > Flush > Straight > Three of a kind > Two pair > Pair > High card

### 7.2 Betting Logic

- Track contributions per player per street
- Calculate side pots when players go all-in
- Handle unraised pots (main pot)
- Split pot logic for tied hands