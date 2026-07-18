# Detailed Design: Frontend Client Strategies & Routing

This document details the shared client Strategy Pattern and routing configurations that decouple the frontend SPA views from the target-specific proxy engines.

Refer to the high-level dashboard architecture in [docs/design.md](docs/design.md) for context.

### 1. Strategy Interface (`RabeccaClient`)

```typescript
export interface RabeccaClient {
  /**
   * Executes a turn-based roleplay completion.
   */
  chatCompletion(options: ChatCompletionRequest): Promise<ChatCompletionResponse>;

  /**
   * Lists all active session IDs.
   */
  listSessions(): Promise<string[]>;

  /**
   * Retrieves the current state and history ledger for a session.
   */
  getSessionDetails(sessionId: string): Promise<SessionDetails>;

  /**
   * Wipes turn history of a session.
   */
  resetSession(sessionId: string): Promise<void>;

  /**
   * Permanently deletes a session.
   */
  deleteSession(sessionId: string): Promise<void>;

  /**
   * Exports the entire session history tree.
   */
  exportSession(sessionId: string): Promise<Record<string, any>>;

  /**
   * Imports a session history tree.
   */
  importSession(sessionId: string, data: Record<string, any>): Promise<void>;
}
```

### 2. Browser Strategy (`InMemoryRabeccaClient`)

```typescript
export class InMemoryRabeccaClient implements RabeccaClient {
  private storage: StorageEngine;
  private sandbox: SandboxInterpreter;
  private llmClient: LlmClient;

  constructor() {
    this.storage = new IndexedDbStorageEngine();
    this.sandbox = new WebWorkerSandbox();
    this.llmClient = new ByokLlmClient();
  }

  async chatCompletion(options: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    // 1. Resolve session ID using session.ts
    // 2. Load previous turn's state from IndexedDB
    // 3. Assemble dynamic system prompt using prompt.ts
    // 4. Invoke LLM client directly via HTTPS
    // 5. If LLM triggers tool, run WebWorkerSandbox and loop
    // 6. Save updated state under current turn key to IndexedDB
    // 7. Prepend proxy turn annotations to output text and return
  }
}
```

### 3. Server API Strategy (`HttpRabeccaClient`)

```typescript
export class HttpRabeccaClient implements RabeccaClient {
  private apiBaseUrl: string;

  constructor(apiBaseUrl: string) {
    this.apiBaseUrl = apiBaseUrl;
  }

  async chatCompletion(options: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const response = await fetch(`${this.apiBaseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.getApiKey()}`
      },
      body: JSON.stringify(options)
    });
    return response.json();
  }
}
```

### 4. Client Bootstrapper

```typescript
export function bootstrapRabeccaClient(): RabeccaClient {
  if (import.meta.env.VITE_RUN_MODE === "browser-only") {
    return new InMemoryRabeccaClient();
  }
  
  const serverUrl = import.meta.env.VITE_API_SERVER_URL || "http://localhost:3000";
  return new HttpRabeccaClient(serverUrl);
}
```

### 5. Conditional Routing Configuration

```typescript
// router.ts
export const routes = [
  {
    path: "/admin",
    component: AdminDashboardPanel
  },
  // Only register the interactive roleplay screen if chat capability is enabled
  ...(import.meta.env.VITE_UI_TYPE !== "admin-only" ? [{
    path: "/chat",
    component: ChatUIPanel
  }] : [])
];
```
