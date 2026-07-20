# RABECCA — RPG Agent BEhind Chat Completion API

A stateful, middleware proxy designed to bridge frontend chat applications with LLM completion backends for text-based RPGs.

## Quick Start

### Prerequisites

- **Node.js** v18+ (with `npm`)
- An **OpenRouter** API key (or other LLM provider)

### Installation

```bash
npm install
```

### Configuration

1. Copy the environment template:
   ```bash
   cp .env.example .env
   ```

2. Edit `.env` and set your proxy key:
   ```
   RPG_AGENT_PROXY_KEY=your-secret-key-here
   ```

3. (Optional) Edit `configs.yaml` to customize orchestration, storage, or LLM settings.

### Development

```bash
# Run with hot-reload
npm run dev

# Run tests
npm test

# Type-check without emitting
npm run typecheck

# Lint
npm run lint
```

### Production Build

```bash
npm run build
npm start
```

### Docker

```bash
# Build and run
docker compose up --build

# Or manually
docker build -t rabecca .
docker run -p 3000:3000 -e RPG_AGENT_PROXY_KEY=your-key rabecca
```

## Architecture

RABECCA is a headless proxy that sits between chat clients (SillyTavern, JanitorAI, etc.) and LLM backends.

```
Chat Client → POST /v1/chat/completions → RABECCA Proxy → LLM Provider
                                            ↓
                                    Session Resolution
                                    State Rehydration
                                    Orchestration Graph
                                    Sandbox Execution
                                    State Persistence
```

### Key Components

| Module | Description |
|--------|-------------|
| `src/core/` | Config loading, sandbox engine, session resolution, trigger calculations |
| `src/storage/` | Abstract storage interface with JSON, SQLite, and PostgreSQL implementations |
| `src/llm/` | LLM client wrapper and dynamic system prompt assembly |
| `src/orchestration/` | Node-based state machine (Summary, Plan, Cleanup, LLM, Tools nodes) |
| `src/tools/` | LLM function-calling tool definitions and execution handlers |
| `src/api/` | Fastify HTTP server, routes, and middleware |
| `client/` | Admin SPA dashboard |

### Storage Engines

| Engine | Use Case |
|--------|----------|
| `json` | Local development — one `.json` file per session |
| `sqlite` | Desktop/Electron — one `.db` file per session |
| `postgres` | Cloud deployment — multi-tenant PostgreSQL |

## API Endpoints

### Chat Completions
- `POST /v1/chat/completions` — Standard OpenAI-compatible endpoint
- `POST /v1/:session_id/chat/completions` — With explicit session ID

### Admin
- `GET /v1/sessions` — List all sessions
- `GET /v1/sessions/:id` — Get session details
- `POST /v1/sessions/:id/reset` — Reset session history
- `DELETE /v1/sessions/:id` — Delete session
- `GET /v1/sessions/:id/export` — Export session data
- `POST /v1/sessions/:id/import` — Import session data
- `GET /v1/status` — System status

### OAuth
- `GET /oauth/login` — Initiate OpenRouter PKCE flow
- `GET /oauth/callback` — OAuth callback handler

## Project Structure

```
rabecca/
├── src/
│   ├── core/               # Config, sandbox, session resolver, triggers
│   ├── types/              # TypeScript type definitions and Zod schemas
│   ├── storage/            # Storage abstraction + implementations
│   ├── llm/                # LLM integration (client, prompt assembly)
│   ├── orchestration/      # Agent orchestration graph
│   ├── tools/              # LLM function-calling tools
│   ├── api/                # HTTP server, routes, middleware
│   └── index.ts            # Entry point
├── client/                 # Admin SPA dashboard
│   ├── index.html
│   └── assets/
├── docs/                   # Specifications
├── configs.yaml            # Default configuration
├── Dockerfile
├── docker-compose.yaml
└── package.json
```

## License

MIT
