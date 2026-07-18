# Detailed Design: Database Schemas & Data Models

This document outlines the database tables, relations, and document store schemas utilized by RABECCA across serverless (PostgreSQL) and browser-based (IndexedDB) adapters.

Refer to the storage section in [docs/design.md](docs/design.md) for context.

### 1. PostgreSQL Schema (Neon Serverless)

```sql
-- Represents an RPG user account
CREATE TABLE users (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE NOT NULL,
    balance_credits NUMERIC(10, 4) NOT NULL DEFAULT 0.0000,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- User API Keys
CREATE TABLE api_keys (
    key_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    key_hash TEXT UNIQUE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Represents an RPG roleplay session
CREATE TABLE sessions (
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, session_id)
);

-- Turn ledger containing states for each unique Turn Key
CREATE TABLE session_turns (
    user_id UUID NOT NULL,
    session_id TEXT NOT NULL,
    turn_key TEXT NOT NULL,
    parent_turn_key TEXT,
    state JSONB NOT NULL,          -- JSONB block of public metrics
    plan JSONB NOT NULL,           -- JSONB block of checklist
    summary TEXT NOT NULL,         -- Text representing the narrative rollup
    hidden_state JSONB NOT NULL,   -- JSONB block of secrets
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, session_id, turn_key),
    FOREIGN KEY (user_id, session_id) REFERENCES sessions(user_id, session_id) ON DELETE CASCADE
);
```

### 2. Document Store / Key-Value Schema (IndexedDB)

IndexedDB uses a single Object Store named `turns` containing the index:
*   `key`: `[sessionId, turnKey]` (Compound Key)
*   `value`:
    ```json
    {
      "sessionId": "string",
      "turnKey": "string",
      "parentTurnKey": "string",
      "gameState": {
        "state": {},
        "plan": [],
        "summary": "",
        "hidden_state": {}
      },
      "createdAt": 1721112344
    }
    ```
