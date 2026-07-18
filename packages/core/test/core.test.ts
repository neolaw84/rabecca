import { describe, it, expect } from "vitest";
import {
  resolveSessionId,
  calculateTurnKey,
  md5,
  assembleSystemPrompt,
  stripProxyAnnotations,
  addProxyAnnotation,
  buildMiddleOutMessages,
  buildStandalonePrompt,
  validateStateConstraints,
  runSafeSandbox,
  runSandboxTransaction,
  FunctionSandboxInterpreter,
  GraphOrchestrator,
  RabeccaCoreEngine,
  GameState,
  SandboxConfig,
  SandboxInterpreter,
  SandboxResult,
  DEFAULT_SANDBOX_CONFIG,
  DEFAULT_GRAPH_CONFIG,
  GraphConfig,
  GraphState,
  LlmToolCall,
  LlmClient,
  CompletionOptions,
  CompletionResponse,
  StorageEngine,
  SessionTurnState,
  EngineConfig,
  EngineRequest,
} from "../src/index.js";

describe("RABECCA Core Engine", () => {
  describe("Session ID Resolution", () => {
    it("should resolve Level 1 query parameter explicit session ID", () => {
      const sessionId = resolveSessionId({
        queryParams: { session_id: "test-query-session" }
      });
      expect(sessionId).toBe("test-query-session");
    });

    it("should resolve Level 1 URL path explicit session ID", () => {
      const sessionId = resolveSessionId({
        urlPath: "/v1/test-path-session/chat/completions"
      });
      expect(sessionId).toBe("test-path-session");
    });

    it("should resolve Level 2 OOC session tag in messages from newest to oldest", () => {
      const sessionId = resolveSessionId({
        messages: [
          { role: "system", content: "Base prompt" },
          { role: "user", content: "[session: session-older] Hello!" },
          { role: "assistant", content: "[session: session-newer] Hi!" }
        ]
      });
      expect(sessionId).toBe("session-newer");
    });

    it("should resolve Level 3 Proxy Annotation in assistant messages from newest to oldest", () => {
      const sessionId = resolveSessionId({
        messages: [
          { role: "system", content: "Base prompt" },
          { role: "assistant", content: "[proxy: session=session-older turn=abcdef1234567890abcdef12]\n\nHello!" },
          { role: "assistant", content: "[proxy: session=session-newer turn=1234567890abcdef12345678]\n\nHi!" }
        ]
      });
      expect(sessionId).toBe("session-newer");
    });

    it("should resolve Level 4 Suffix Hash + Username prefix (concatenated, then MD5 hashed)", () => {
      const sysMsg = "A".repeat(500) + "Suffix Content";
      const sessionId = resolveSessionId({
        messages: [
          { role: "system", content: sysMsg },
          { role: "user", content: "Shan Yu: I draw my sword\nAnother line" }
        ]
      });
      const suffix = sysMsg.substring(sysMsg.length - 300);
      const username = "Shan Yu";
      const expectedHash = md5((suffix + username).replace(/\s+/g, ""));
      expect(sessionId).toBe(expectedHash);
    });

    it("should resolve Level 4 fallback using first assistant message when system message is absent", () => {
      const assistantMsg = "B".repeat(500) + "Assistant Suffix";
      const sessionId = resolveSessionId({
        messages: [
          { role: "assistant", content: assistantMsg },
          { role: "user", content: "Li Shang: Direct me\nAnother line" }
        ]
      });
      const suffix = assistantMsg.substring(assistantMsg.length - 300);
      const username = "Li Shang";
      const expectedHash = md5((suffix + username).replace(/\s+/g, ""));
      expect(sessionId).toBe(expectedHash);
    });

    it("should fallback to unknown-session if unresolved", () => {
      const sessionId = resolveSessionId({});
      expect(sessionId).toBe("unknown-session");
    });
  });

  describe("Turn Key Cryptography", () => {
    it("should compute a 24-character hex turn key", () => {
      const turnKey = calculateTurnKey("session-123", "user message", "assistant response");
      expect(turnKey).toHaveLength(24);
      expect(typeof turnKey).toBe("string");
    });
  });

  describe("Prompt Assembly and Annotation", () => {
    const sandboxConfig: SandboxConfig = {
      maxDepth: 4,
      maxWidth: 32,
      maxStringLength: 80,
      timeoutMs: 1000
    };

    const gameState: GameState = {
      state: { hp: 10, gold: 50 },
      plan: [{ id: 1, text: "Enter dungeon" }],
      summary: "The hero starts the journey.",
      hidden_state: { monsterHp: 20 }
    };

    it("should assemble dynamic system prompt correctly", () => {
      const prompt = assembleSystemPrompt({
        baseSystemPrompt: "Play a fantasy game.",
        gameState,
        remainingBudget: 5,
        sandboxConfig
      });
      expect(prompt).toContain("Play a fantasy game.");
      expect(prompt).toContain('"hp": 10');
      expect(prompt).toContain("monsterHp");
      expect(prompt).toContain("Enter dungeon");
      expect(prompt).toContain("Remaining Tool Call Budget: 5");
    });

    it("should strip proxy annotations from incoming message contents", () => {
      const rawContent = "[proxy: session=123 turn=abc123abc123abc123abc123]\n\nHello hero!";
      const stripped = stripProxyAnnotations(rawContent);
      expect(stripped).toBe("Hello hero!");
    });

    it("should append proxy annotations to assistant response", () => {
      const response = addProxyAnnotation("Hello hero!", "sess-1", "turn-1");
      expect(response).toBe("[proxy: session=sess-1 turn=turn-1]\n\nHello hero!");
    });
  });

  describe("Sandbox Constraints and Rollback (Legacy runSafeSandbox)", () => {
    const sandboxConfig: SandboxConfig = {
      maxDepth: 3,
      maxWidth: 4,
      maxStringLength: 20,
      timeoutMs: 1000
    };

    it("should pass validation for valid state objects", () => {
      const state = {
        level: 1,
        items: ["sword", "shield"],
        stats: { hp: 10 }
      };
      expect(() => validateStateConstraints(state, sandboxConfig)).not.toThrow();
    });

    it("should throw error when depth exceeds maxDepth", () => {
      const state = {
        a: {
          b: {
            c: {
              d: 1 // Depth 4, exceeds maxDepth 3
            }
          }
        }
      };
      expect(() => validateStateConstraints(state, sandboxConfig)).toThrow(/depth/);
    });

    it("should throw error when string exceeds maxStringLength", () => {
      const state = {
        name: "This is a very long string name" // Length 31, exceeds maxStringLength 20
      };
      expect(() => validateStateConstraints(state, sandboxConfig)).toThrow(/length/);
    });

    it("should rollback changes on runner failure or constraint violation", () => {
      const state = { hp: 10 };
      const hidden = { secret: "safe" };

      const result = runSafeSandbox({
        state,
        hiddenState: hidden,
        codeRunner: (s, h) => {
          s.hp = 99;
          s.invalidLongString = "This is extremely long string to fail validation";
        },
        config: sandboxConfig
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("length");
      // State should be rolled back to original
      expect(state.hp).toBe(10);
      expect((state as any).invalidLongString).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // Session 1: SandboxInterpreter Interface & runSandboxTransaction Tests
  // ---------------------------------------------------------------------------
  describe("SandboxInterpreter Interface (Session 1)", () => {
    const config: SandboxConfig = {
      maxDepth: 3,
      maxWidth: 4,
      maxStringLength: 20,
      timeoutMs: 500
    };

    it("DEFAULT_SANDBOX_CONFIG should have correct default values", () => {
      expect(DEFAULT_SANDBOX_CONFIG.maxDepth).toBe(4);
      expect(DEFAULT_SANDBOX_CONFIG.maxWidth).toBe(32);
      expect(DEFAULT_SANDBOX_CONFIG.maxStringLength).toBe(80);
      expect(DEFAULT_SANDBOX_CONFIG.timeoutMs).toBe(1000);
    });

    it("FunctionSandboxInterpreter should successfully execute a mutation", async () => {
      const state = { hp: 10, gold: 5 };
      const hidden = { bossHp: 50 };

      const interpreter = new FunctionSandboxInterpreter((s, h) => {
        s.hp -= 3;
        h.bossHp -= 10;
      });

      const result = await runSandboxTransaction(interpreter, "", state, hidden, config);

      expect(result.success).toBe(true);
      expect(state.hp).toBe(7);
      expect(hidden.bossHp).toBe(40);
    });

    it("runSandboxTransaction should roll back state when interpreter reports failure", async () => {
      const state = { hp: 10 };
      const hidden = { bossHp: 50 };

      const interpreter = new FunctionSandboxInterpreter((s, h) => {
        s.hp = 0;
        throw new Error("Syntax error in code");
      });

      const result = await runSandboxTransaction(interpreter, "", state, hidden, config);

      expect(result.success).toBe(false);
      expect(result.error).toContain("Syntax error");
      // State must be fully rolled back
      expect(state.hp).toBe(10);
      expect(hidden.bossHp).toBe(50);
    });

    it("runSandboxTransaction should roll back state when post-execution constraints fail", async () => {
      const state = { hp: 10 };
      const hidden = { secret: "ok" };

      const interpreter = new FunctionSandboxInterpreter((s, h) => {
        // Mutation looks successful to interpreter but violates maxStringLength
        s.name = "A string that is way too long for the constraint"; // > 20 chars
      });

      const result = await runSandboxTransaction(interpreter, "", state, hidden, config);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/length/i);
      // Rollback must have removed the invalid key
      expect((state as any).name).toBeUndefined();
      expect(state.hp).toBe(10);
    });

    it("runSandboxTransaction should roll back when hiddenState violates constraints", async () => {
      const state = { hp: 10 };
      const hidden = { bossHp: 50 };

      const interpreter = new FunctionSandboxInterpreter((s, h) => {
        h.log = "This is way too long for max string length of 20";
      });

      const result = await runSandboxTransaction(interpreter, "", state, hidden, config);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/length/i);
      expect((hidden as any).log).toBeUndefined();
      expect(hidden.bossHp).toBe(50);
    });

    it("runSandboxTransaction should roll back on nesting depth violation", async () => {
      const state = { level: 1 };
      const hidden = {};

      const interpreter = new FunctionSandboxInterpreter((s, h) => {
        s.deep = { a: { b: { c: 1 } } }; // depth 4 from root, exceeds maxDepth 3
      });

      const result = await runSandboxTransaction(interpreter, "", state, hidden, config);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/depth/i);
      expect((state as any).deep).toBeUndefined();
      expect(state.level).toBe(1);
    });

    it("runSandboxTransaction should roll back on width violation", async () => {
      const state = { level: 1 };
      const hidden = {};

      const interpreter = new FunctionSandboxInterpreter((s, h) => {
        // Adds 5 keys, exceeding maxWidth of 4
        s.a = 1; s.b = 2; s.c = 3; s.d = 4; s.e = 5;
      });

      const result = await runSandboxTransaction(interpreter, "", state, hidden, config);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/width/i);
      expect(state.level).toBe(1);
      // All added keys should be gone
      expect((state as any).a).toBeUndefined();
    });

    it("SandboxResult should carry captured logs from interpreter", async () => {
      const state = { hp: 10 };
      const hidden = {};
      const logs: string[] = [];

      // Custom interpreter that captures logs
      const loggingInterpreter: SandboxInterpreter = {
        async run(code, s, h, cfg): Promise<SandboxResult> {
          logs.push("Executing code block");
          s.hp -= 2;
          return { success: true, logs: ["Executed: hp -= 2"] };
        }
      };

      const result = await runSandboxTransaction(loggingInterpreter, "state.hp -= 2;", state, hidden, config);

      expect(result.success).toBe(true);
      expect(result.logs).toContain("Executed: hp -= 2");
      expect(state.hp).toBe(8);
    });

    it("runSandboxTransaction should handle interpreter that throws unexpectedly", async () => {
      const state = { hp: 20 };
      const hidden = { level: 1 };

      // Interpreter that throws instead of returning SandboxResult
      const crashingInterpreter: SandboxInterpreter = {
        async run(): Promise<SandboxResult> {
          throw new Error("Interpreter crashed unexpectedly");
        }
      };

      const result = await runSandboxTransaction(crashingInterpreter, "", state, hidden, config);

      expect(result.success).toBe(false);
      expect(result.error).toContain("Interpreter crashed unexpectedly");
      // State must be fully preserved
      expect(state.hp).toBe(20);
      expect(hidden.level).toBe(1);
    });

    it("should provide detailed path tracking for nested validation errors", async () => {
      const state = {
        deep: {
          nested: {
            list: ["a", "b", "c"]
          }
        }
      };
      const hidden = {};

      const configWithHigherDepth = {
        maxDepth: 5,
        maxWidth: 4,
        maxStringLength: 20,
        timeoutMs: 500
      };

      const interpreterDepth = new FunctionSandboxInterpreter((s) => {
        s.deep.nested.list.push({ too: { deep: { nested: 1 } } }); // depth 6 at this branch
      });

      const resultDepth = await runSandboxTransaction(interpreterDepth, "", state, hidden, configWithHigherDepth);
      expect(resultDepth.success).toBe(false);
      expect(resultDepth.error).toContain("State nesting depth limit exceeded at 'state.deep.nested.list[3].too'");

      const interpreterLength = new FunctionSandboxInterpreter((s) => {
        s.deep.nested.list[0] = "This is extremely long string value"; // length 35 > maxStringLength 20
      });

      const resultLength = await runSandboxTransaction(interpreterLength, "", state, hidden, configWithHigherDepth);
      expect(resultLength.success).toBe(false);
      expect(resultLength.error).toContain("String length limit exceeded at 'state.deep.nested.list[0]'");
      expect(resultLength.error).toContain("AVOID storing narrative logs");
    });

    it("should format validation errors with structured headers and self-correction warnings", async () => {
      const state = { hp: 10 };
      const hidden = {};

      const interpreter = new FunctionSandboxInterpreter((s) => {
        s.hp = "This is way too long for HP"; // length 27 > maxStringLength 20
      });

      const result = await runSandboxTransaction(interpreter, "", state, hidden, config);

      expect(result.success).toBe(false);
      expect(result.error).toContain("--- Sandbox Validation Error ---");
      expect(result.error).toContain("Notice: You have wasted one tool call due to this validation failure.");
    });
  });

});

// ---------------------------------------------------------------------------
// Session 2: Graph Orchestrator — Full Node-Graph Execution Loop Tests
//
// Staggered trigger formulas (intervals: plan=3, summary=5, cleanup=10):
//   plan:    (t-1) % 3 === 0  → fires at T=1, 4, 7, 10, 13...
//   summary: (t+1) % 5 === 0  → fires at T=4, 9, 14, 19...
//   cleanup: t % 10 === 0     → fires at T=10, 20, 30...
//
// Notable turns in the 10-turn cycle:
//   T=1:  plan only
//   T=2:  nothing
//   T=4:  plan + summary
//   T=9:  summary only
//   T=10: plan + cleanup
//   T=20: cleanup only
// ---------------------------------------------------------------------------
describe("Graph Orchestrator (Session 2)", () => {
  const makeGameState = (): GameState => ({
    state: {}, plan: [], summary: "", hidden_state: {}
  });

  const makeState = (
    currentNode: GraphState["currentNode"],
    turnNumber: number,
    overrides: Partial<GraphState> = {}
  ): GraphState => ({
    currentNode,
    turnNumber,
    iterationsUsed: 0,
    gameState: makeGameState(),
    pendingToolCalls: [],
    visited: { summary: false, plan: false, cleanup: false },
    bundled: { summary: false, plan: false, cleanup: false },
    ...overrides,
  });

  const graphConfig: GraphConfig = {
    maxIterations: 5,
    bundleLlm: { summary: false, plan: false, cleanup: false },
    periodicIntervals: {
      summary: 5,
      plan: 3,
      cleanup: 10,
    },
  };

  // --- evaluateTrigger ---

  describe("evaluateTrigger", () => {
    it("should fire standalone when turn aligns with interval (summary formula: (t+1)%5=0)", () => {
      // Turn 4: (4+1)%5 = 5%5 = 0 → fires standalone
      const orchestrator = new GraphOrchestrator(graphConfig);
      const result = orchestrator.evaluateTrigger("summary", 4);
      expect(result.fires).toBe(true);
      expect(result.isStandalone).toBe(true);
    });

    it("should not fire when turn does not align", () => {
      // Turn 5: (5+1)%5 = 6%5 = 1 ≠ 0 → does not fire
      const orchestrator = new GraphOrchestrator(graphConfig);
      const result = orchestrator.evaluateTrigger("summary", 5);
      expect(result.fires).toBe(false);
      expect(result.isStandalone).toBe(false);
    });

    it("should fire but as bundled when bundleLlm.summary is true", () => {
      // Turn 4: summary fires but bundleLlm.summary=true → isStandalone=false
      const bundledConfig: GraphConfig = {
        ...graphConfig,
        bundleLlm: { summary: true, plan: true, cleanup: true },
      };
      const orchestrator = new GraphOrchestrator(bundledConfig);
      const result = orchestrator.evaluateTrigger("summary", 4);
      expect(result.fires).toBe(true);
      expect(result.isStandalone).toBe(false);
    });

    it("should never fire when interval is 0 (disabled)", () => {
      const disabledConfig: GraphConfig = {
        ...graphConfig,
        periodicIntervals: { ...graphConfig.periodicIntervals, plan: 0 }
      };
      const orchestrator = new GraphOrchestrator(disabledConfig);
      // Plan disabled — none of these should fire
      expect(orchestrator.evaluateTrigger("plan", 1).fires).toBe(false);
      expect(orchestrator.evaluateTrigger("plan", 4).fires).toBe(false);
      expect(orchestrator.evaluateTrigger("plan", 0).fires).toBe(false);
    });
  });

  // --- nextNode: start routing ---

  describe("nextNode from [start]", () => {
    it("should route start → summary when summary interval fires", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 4: (4+1)%5=0 → summary fires; plan also fires (3%3=0) but summary is checked first
      const state = makeState("start", 4);
      expect(orchestrator.nextNode(state)).toBe("summary");
    });

    it("should route start → plan when plan fires but summary does not", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 1: plan fires (0%3=0), summary does not (2%5≠0), cleanup does not
      const state = makeState("start", 1);
      expect(orchestrator.nextNode(state)).toBe("plan");
    });

    it("should route start → cleanup when only cleanup fires", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 20: cleanup fires (20%10=0), plan does not (19%3=1≠0), summary does not (21%5=1≠0)
      const state = makeState("start", 20);
      expect(orchestrator.nextNode(state)).toBe("cleanup");
    });

    it("should route start → llm when no periodic node fires", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 2: plan (1%3≠0), summary (3%5≠0), cleanup (2%10≠0) — nothing fires
      const state = makeState("start", 2);
      expect(orchestrator.nextNode(state)).toBe("llm");
    });

    it("should route start → llm when periodic nodes fire but bundleLlm=true (bundled mode)", () => {
      // Turn 4: plan and summary fire, but both are bundled — no standalone → routes to llm
      const bundledConfig: GraphConfig = {
        ...graphConfig,
        bundleLlm: { summary: true, plan: true, cleanup: true },
      };
      const orchestrator = new GraphOrchestrator(bundledConfig);
      const state = makeState("start", 4);
      expect(orchestrator.nextNode(state)).toBe("llm");
    });
  });

  // --- nextNode: standalone chain ---

  describe("nextNode standalone chain (summary → plan → cleanup → llm)", () => {
    it("should chain summary → plan when both fire at the same turn", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 4: summary fires (4+1)%5=0, plan fires (4-1)%3=0, cleanup does not (4%10≠0)
      const state = makeState("summary", 4);
      expect(orchestrator.nextNode(state)).toBe("plan");
      expect(state.visited.summary).toBe(true);
    });

    it("should chain summary → cleanup when plan does not fire (overlapping intervals)", () => {
      // Use intervals that cause summary and cleanup to overlap at T=4 but plan does not:
      //   plan=7: (4-1)%7=3≠0 ✗   summary=5: (4+1)%5=0 ✓   cleanup=4: 4%4=0 ✓
      const overlapConfig: GraphConfig = {
        ...graphConfig,
        periodicIntervals: { plan: 7, summary: 5, cleanup: 4 },
      };
      const orchestrator = new GraphOrchestrator(overlapConfig);
      const state = makeState("summary", 4);
      expect(orchestrator.nextNode(state)).toBe("cleanup");
    });

    it("should chain summary → llm when neither plan nor cleanup fires", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 9: summary fires (9+1)%5=0, plan does NOT (8%3=2≠0), cleanup does NOT (9%10≠0)
      const state = makeState("summary", 9);
      expect(orchestrator.nextNode(state)).toBe("llm");
    });

    it("should chain plan → cleanup when cleanup fires", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 10: plan fires (9%3=0), cleanup fires (10%10=0)
      const state = makeState("plan", 10);
      expect(orchestrator.nextNode(state)).toBe("cleanup");
      expect(state.visited.plan).toBe(true);
    });

    it("should chain plan → llm when cleanup does not fire", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 1: plan fires (0%3=0), cleanup does NOT (1%10≠0)
      const state = makeState("plan", 1);
      expect(orchestrator.nextNode(state)).toBe("llm");
    });

    it("should route cleanup → llm always", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const state = makeState("cleanup", 10);
      expect(orchestrator.nextNode(state)).toBe("llm");
      expect(state.visited.cleanup).toBe(true);
    });

    it("should skip already-visited standalone nodes in chain", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 4: both plan and summary fire, but summary was already visited
      const state = makeState("start", 4, {
        visited: { summary: true, plan: false, cleanup: false }
      });
      // Should skip summary (visited) and go directly to plan
      expect(orchestrator.nextNode(state)).toBe("plan");
    });
  });

  // --- nextNode: llm routing ---

  describe("nextNode from [llm]", () => {
    it("should route llm → tools when pending tool calls exist", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const toolCall: LlmToolCall = {
        id: "call_1", name: "execute_code_sandbox", arguments: "{}"
      };
      const state = makeState("llm", 1, {
        iterationsUsed: 1,
        pendingToolCalls: [toolCall],
      });
      expect(orchestrator.nextNode(state)).toBe("tools");
    });

    it("should route llm → end when no tool calls are pending", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const state = makeState("llm", 1, {
        iterationsUsed: 1,
        pendingToolCalls: [],
      });
      expect(orchestrator.nextNode(state)).toBe("end");
    });

    it("should route llm → end when budget is exhausted, even if tool calls are pending", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const toolCall: LlmToolCall = {
        id: "call_1", name: "execute_code_sandbox", arguments: "{}"
      };
      const state = makeState("llm", 1, {
        iterationsUsed: 5, // equals maxIterations
        pendingToolCalls: [toolCall],
      });
      expect(orchestrator.nextNode(state)).toBe("end");
    });

    it("should allow tool calls up to but not including maxIterations", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const toolCall: LlmToolCall = {
        id: "call_1", name: "roll_xdy", arguments: "{}"
      };
      const state = makeState("llm", 1, {
        iterationsUsed: 4, // one below maxIterations=5
        pendingToolCalls: [toolCall],
      });
      expect(orchestrator.nextNode(state)).toBe("tools");
    });
  });

  // --- nextNode: tools routing ---

  describe("nextNode from [tools]", () => {
    it("should always route tools → llm", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const state = makeState("tools", 1);
      expect(orchestrator.nextNode(state)).toBe("llm");
    });
  });

  // --- nextNode: end ---

  describe("nextNode from [end]", () => {
    it("should always route end → end", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const state = makeState("end", 1);
      expect(orchestrator.nextNode(state)).toBe("end");
    });
  });

  // --- computeTurnTriggers ---

  describe("computeTurnTriggers", () => {
    it("should return correct triggers for turn 4 (plan + summary fire)", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      // Turn 4: plan fires (4-1)%3=3%3=0 ✓, summary fires (4+1)%5=5%5=0 ✓, cleanup (4%10≠0)
      const triggers = orchestrator.computeTurnTriggers(4);
      expect(triggers.summary.fires).toBe(true);
      expect(triggers.summary.isStandalone).toBe(true);
      expect(triggers.plan.fires).toBe(true);
      expect(triggers.plan.isStandalone).toBe(true);
      expect(triggers.cleanup.fires).toBe(false);
    });

    it("should mark nodes as bundled per task when bundleLlm flags are set", () => {
      // Turn 4: plan and summary both fire. With bundleLlm.summary=true: summary is bundled.
      const bundledConfig: GraphConfig = {
        ...graphConfig,
        bundleLlm: { summary: true, plan: false, cleanup: false },
      };
      const orchestrator = new GraphOrchestrator(bundledConfig);
      const triggers = orchestrator.computeTurnTriggers(4);
      expect(triggers.summary.fires).toBe(true);
      expect(triggers.summary.isStandalone).toBe(false); // bundled
      expect(triggers.plan.fires).toBe(true);
      expect(triggers.plan.isStandalone).toBe(true);   // still standalone
    });
  });

  // --- createInitialState ---

  describe("createInitialState", () => {
    it("should initialize state at start node with turn number and empty pending calls", () => {
      const orchestrator = new GraphOrchestrator(graphConfig);
      const gameState = makeGameState();
      const state = orchestrator.createInitialState(1, gameState);
      expect(state.currentNode).toBe("start");
      expect(state.turnNumber).toBe(1);
      expect(state.iterationsUsed).toBe(0);
      expect(state.pendingToolCalls).toHaveLength(0);
      expect(state.visited.summary).toBe(false);
      expect(state.visited.plan).toBe(false);
      expect(state.visited.cleanup).toBe(false);
    });

    it("should pre-compute bundled flags when bundleLlm.summary is true", () => {
      // Turn 9: summary fires (9+1)%5=10%5=0 ✓, plan does NOT (8%3=2≠0)
      const bundledConfig: GraphConfig = {
        ...graphConfig,
        bundleLlm: { summary: true, plan: true, cleanup: true },
      };
      const orchestrator = new GraphOrchestrator(bundledConfig);
      const gameState = makeGameState();
      const state = orchestrator.createInitialState(9, gameState);
      // summary fires and is bundled → bundled.summary=true
      expect(state.bundled.summary).toBe(true);
      // plan does NOT fire on turn 9 → bundled.plan=false
      expect(state.bundled.plan).toBe(false);
    });

    it("should set bundled.* to false when nodes fire standalone (bundleLlm=false)", () => {
      const orchestrator = new GraphOrchestrator(graphConfig); // all bundleLlm=false
      const gameState = makeGameState();
      // Turn 4: summary and plan both fire standalone
      const state = orchestrator.createInitialState(4, gameState);
      expect(state.bundled.summary).toBe(false); // fires standalone, not bundled
      expect(state.bundled.plan).toBe(false);    // fires standalone, not bundled
    });
  });
});

// ---------------------------------------------------------------------------
// Session 3: Staggered Trigger Formula Verification
// ---------------------------------------------------------------------------
describe("Staggered Trigger Formulas (Session 3)", () => {
  const config: GraphConfig = {
    maxIterations: 5,
    bundleLlm: { summary: false, plan: false, cleanup: false },
    periodicIntervals: { summary: 5, plan: 3, cleanup: 10 },
  };
  const orchestrator = new GraphOrchestrator(config);

  describe("plan formula: (turnNumber - 1) % interval === 0", () => {
    it("should fire at turn 1 (first turn of every session)", () => {
      // (1-1)%3 = 0 → fires
      expect(orchestrator.evaluateTrigger("plan", 1).fires).toBe(true);
    });
    it("should fire at turn 4 (second cycle: interval+1)", () => {
      // (4-1)%3 = 3%3 = 0 → fires
      expect(orchestrator.evaluateTrigger("plan", 4).fires).toBe(true);
    });
    it("should fire at turn 7 (third cycle)", () => {
      // (7-1)%3 = 6%3 = 0 → fires
      expect(orchestrator.evaluateTrigger("plan", 7).fires).toBe(true);
    });
    it("should NOT fire at turn 2", () => {
      expect(orchestrator.evaluateTrigger("plan", 2).fires).toBe(false);
    });
    it("should NOT fire at turn 3", () => {
      expect(orchestrator.evaluateTrigger("plan", 3).fires).toBe(false);
    });
  });

  describe("summary formula: (turnNumber + 1) % interval === 0", () => {
    it("should fire at turn 4 (interval-1: first cycle pre-end)", () => {
      // (4+1)%5 = 5%5 = 0 → fires
      expect(orchestrator.evaluateTrigger("summary", 4).fires).toBe(true);
    });
    it("should fire at turn 9 (second cycle pre-end)", () => {
      // (9+1)%5 = 10%5 = 0 → fires
      expect(orchestrator.evaluateTrigger("summary", 9).fires).toBe(true);
    });
    it("should NOT fire at turn 1 (cycle start)", () => {
      expect(orchestrator.evaluateTrigger("summary", 1).fires).toBe(false);
    });
    it("should NOT fire at turn 5 (cycle midpoint)", () => {
      // (5+1)%5 = 6%5 = 1 ≠ 0 — the old formula would have fired here, the new one does not
      expect(orchestrator.evaluateTrigger("summary", 5).fires).toBe(false);
    });
  });

  describe("cleanup formula: turnNumber % interval === 0", () => {
    it("should fire at turn 10 (first cycle end)", () => {
      expect(orchestrator.evaluateTrigger("cleanup", 10).fires).toBe(true);
    });
    it("should fire at turn 20 (second cycle end)", () => {
      expect(orchestrator.evaluateTrigger("cleanup", 20).fires).toBe(true);
    });
    it("should NOT fire at turn 9", () => {
      expect(orchestrator.evaluateTrigger("cleanup", 9).fires).toBe(false);
    });
    it("should NOT fire at turn 11", () => {
      expect(orchestrator.evaluateTrigger("cleanup", 11).fires).toBe(false);
    });
  });

  describe("non-overlap guarantee within a shared-interval 10-turn cycle", () => {
    it("should only fire plan at turn 1 (cycle start)", () => {
      const t = orchestrator.computeTurnTriggers(1);
      expect(t.plan.fires).toBe(true);
      expect(t.summary.fires).toBe(false);
      expect(t.cleanup.fires).toBe(false);
    });
    it("should fire plan AND summary at turn 4 (overlap by design at interval=3,5)", () => {
      const t = orchestrator.computeTurnTriggers(4);
      expect(t.plan.fires).toBe(true);
      expect(t.summary.fires).toBe(true);
      expect(t.cleanup.fires).toBe(false);
    });
    it("should only fire summary at turn 9 (cycle pre-end)", () => {
      const t = orchestrator.computeTurnTriggers(9);
      expect(t.summary.fires).toBe(true);
      expect(t.plan.fires).toBe(false);
      expect(t.cleanup.fires).toBe(false);
    });
    it("should only fire cleanup at turn 20 (plan and summary not aligned)", () => {
      // T=20: plan (19%3=1≠0), summary (21%5=1≠0), cleanup (20%10=0)
      const t = orchestrator.computeTurnTriggers(20);
      expect(t.cleanup.fires).toBe(true);
      expect(t.plan.fires).toBe(false);
      expect(t.summary.fires).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// Session 3: isFinalIteration — Budget Exhaustion Detection
// ---------------------------------------------------------------------------
describe("isFinalIteration (Session 3)", () => {
  const config: GraphConfig = {
    maxIterations: 5,
    bundleLlm: { summary: false, plan: false, cleanup: false },
    periodicIntervals: { summary: 5, plan: 3, cleanup: 10 },
  };
  const orchestrator = new GraphOrchestrator(config);

  const makeIFState = (iterationsUsed: number): GraphState => ({
    currentNode: "llm",
    turnNumber: 1,
    iterationsUsed,
    gameState: { state: {}, plan: [], summary: "", hidden_state: {} },
    pendingToolCalls: [],
    visited: { summary: false, plan: false, cleanup: false },
    bundled: { summary: false, plan: false, cleanup: false },
  });

  it("should return false for iteration 0 (budget fully available)", () => {
    expect(orchestrator.isFinalIteration(makeIFState(0))).toBe(false);
  });
  it("should return false for iteration 3 (below maxIterations-1=4)", () => {
    expect(orchestrator.isFinalIteration(makeIFState(3))).toBe(false);
  });
  it("should return true for iteration 4 (= maxIterations-1: the 5th call must be toolless)", () => {
    expect(orchestrator.isFinalIteration(makeIFState(4))).toBe(true);
  });
  it("should return true when iterationsUsed already exceeds maxIterations-1", () => {
    expect(orchestrator.isFinalIteration(makeIFState(5))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Session 3: RabeccaCoreEngine Integration Tests
// ---------------------------------------------------------------------------
describe("RabeccaCoreEngine Integration (Session 3)", () => {

  // --- Mock Implementations ---

  class MockStorage implements StorageEngine {
    private store = new Map<string, Map<string, SessionTurnState>>();
    async loadState(sessionId: string, turnKey: string): Promise<SessionTurnState | null> {
      return this.store.get(sessionId)?.get(turnKey) ?? null;
    }
    async saveState(sessionId: string, turnKey: string, state: SessionTurnState): Promise<void> {
      if (!this.store.has(sessionId)) this.store.set(sessionId, new Map());
      this.store.get(sessionId)!.set(turnKey, state);
    }
    async resetSession(sessionId: string): Promise<void> { this.store.delete(sessionId); }
    async deleteSession(sessionId: string): Promise<void> { this.store.delete(sessionId); }
    async listSessions(): Promise<string[]> { return [...this.store.keys()]; }
    async exportSession(sessionId: string): Promise<Record<string, SessionTurnState>> {
      return Object.fromEntries(this.store.get(sessionId)?.entries() ?? []);
    }
    async importSession(sessionId: string, data: Record<string, SessionTurnState>): Promise<void> {
      this.store.set(sessionId, new Map(Object.entries(data)));
    }
  }

  interface MockLlmResponse { content: string; toolCalls?: LlmToolCall[]; }

  class MockLlm implements LlmClient {
    readonly capturedOptions: CompletionOptions[] = [];
    private queue: MockLlmResponse[];
    constructor(responses: MockLlmResponse[]) { this.queue = [...responses]; }
    async complete(options: CompletionOptions): Promise<CompletionResponse> {
      this.capturedOptions.push(options);
      const r = this.queue.shift() ?? { content: "(no mock response)" };
      return { content: r.content, toolCalls: r.toolCalls };
    }
  }

  class MockSandbox implements SandboxInterpreter {
    async run(_code: string, _s: Record<string, any>, _h: Record<string, any>, _c: SandboxConfig): Promise<SandboxResult> {
      return { success: true, logs: ["sandbox-ok"] };
    }
  }

  // No periodic triggers by default in engine integration tests (intervals set to 0)
  const baseConfig: EngineConfig = {
    graphConfig: {
      maxIterations: 3,
      bundleLlm: { summary: false, plan: false, cleanup: false },
      periodicIntervals: { summary: 0, plan: 0, cleanup: 0 },
    },
    sandboxConfig: DEFAULT_SANDBOX_CONFIG,
    mainModel: "mock-model",
  };

  const simpleRequest = (userMsg: string, sessionId: string): EngineRequest => ({
    queryParams: { session_id: sessionId },
    messages: [
      { role: "system", content: "You are a helpful guide." },
      { role: "user", content: userMsg },
    ],
  });

  // --- Basic round-trip ---

  it("should process a simple no-tool request and return an annotated response", async () => {
    const storage = new MockStorage();
    const llm = new MockLlm([{ content: "Hello, adventurer!" }]);
    const engine = new RabeccaCoreEngine(baseConfig, storage, llm, new MockSandbox());

    const result = await engine.processRequest(simpleRequest("Hello!", "sess-basic"));

    expect(result.sessionId).toBe("sess-basic");
    expect(result.turnKey).toBeTruthy();
    // Response must be prefixed with [proxy: session=... turn=...]
    expect(result.content).toMatch(/^\[proxy: session=sess-basic turn=[a-fA-F0-9]+\]/m);
    expect(result.content).toContain("Hello, adventurer!");
  });

  // --- Tool call + state persistence ---

  it("should execute tool calls and persist the mutated game state", async () => {
    const storage = new MockStorage();
    const llm = new MockLlm([
      // First LLM call: issues update_plan tool
      {
        content: "",
        toolCalls: [{
          id: "c1",
          name: "update_plan",
          arguments: JSON.stringify({ checklist: [{ description: "Find the artifact" }] }),
        }],
      },
      // Second LLM call (after tool result): produces final dialogue
      { content: "Quest log updated — seek the artifact!" },
    ]);
    const engine = new RabeccaCoreEngine(baseConfig, storage, llm, new MockSandbox());

    const result = await engine.processRequest(simpleRequest("Start the quest!", "sess-tool"));

    const saved = await storage.loadState("sess-tool", result.turnKey);
    expect(saved).not.toBeNull();
    expect(saved!.turnNumber).toBe(1);
    expect(saved!.gameState.plan).toHaveLength(1);
    expect(saved!.gameState.plan[0].description).toBe("Find the artifact");
    expect(result.content).toContain("Quest log updated");
  });

  // --- Sequential turn key chaining ---

  it("should load previous state and increment turn number across sequential turns", async () => {
    const storage = new MockStorage();
    const engine = new RabeccaCoreEngine(
      baseConfig,
      storage,
      new MockLlm([{ content: "Turn 1 response" }, { content: "Turn 2 response" }]),
      new MockSandbox()
    );

    // Turn 1
    const result1 = await engine.processRequest(simpleRequest("First message", "sess-seq"));
    const saved1 = await storage.loadState("sess-seq", result1.turnKey);
    expect(saved1!.turnNumber).toBe(1);

    // Turn 2: carry the annotated assistant response forward
    const result2 = await engine.processRequest({
      queryParams: { session_id: "sess-seq" },
      messages: [
        { role: "system", content: "You are a helpful guide." },
        { role: "user", content: "First message" },
        { role: "assistant", content: result1.content }, // contains proxy annotation
        { role: "user", content: "Second message" },
      ],
    });
    const saved2 = await storage.loadState("sess-seq", result2.turnKey);
    expect(saved2!.turnNumber).toBe(2);
  });

  // --- Budget exhaustion: strip tools on final iteration ---

  it("should omit tools from the final iteration call when budget is exhausted", async () => {
    // maxIterations=2: first call returns a tool call, second (final) must be toolless
    const tightConfig: EngineConfig = {
      ...baseConfig,
      graphConfig: { ...baseConfig.graphConfig, maxIterations: 2 },
    };
    const llm = new MockLlm([
      {
        content: "",
        toolCalls: [{ id: "c1", name: "roll_xdy", arguments: JSON.stringify({ num_dice: 1, num_sides: 6 }) }],
      },
      { content: "The dice have spoken!" },
    ]);
    const engine = new RabeccaCoreEngine(tightConfig, new MockStorage(), llm, new MockSandbox());
    await engine.processRequest(simpleRequest("Roll the dice!", "sess-budget"));

    // First call: tools should be bound
    expect(llm.capturedOptions[0].tools).toBeDefined();
    expect(llm.capturedOptions[0].tools!.length).toBeGreaterThan(0);
    // Second call (final): tools must be omitted
    expect(llm.capturedOptions[1].tools).toBeUndefined();
    expect(llm.capturedOptions).toHaveLength(2);
  });

  // --- buildMiddleOutMessages (used by standalone nodes) ---

  describe("buildMiddleOutMessages", () => {
    const msgs: import("../src/index.js").ChatMessage[] = [
      { role: "user", content: "msg1" },
      { role: "assistant", content: "msg2" },
      { role: "user", content: "msg3" },
      { role: "assistant", content: "msg4" },
      { role: "user", content: "msg5" },
    ];

    it("should return messages unchanged when count <= retainFirst + retainLast", () => {
      const result = buildMiddleOutMessages(msgs, 1, 6);
      expect(result).toHaveLength(5);
    });

    it("should compress the middle when messages exceed the window", () => {
      const result = buildMiddleOutMessages(msgs, 1, 2);
      // 5 messages: keep first 1, omit 2, keep last 2 → total 4 (1 + placeholder + 2)
      expect(result).toHaveLength(4);
      expect(result[1].role).toBe("system"); // placeholder
      expect(result[1].content).toContain("omitted");
      expect(result[result.length - 1].content).toBe("msg5");
    });
  });
});

// ---------------------------------------------------------------------------
// Session 4: Turn Branching & Error Integration Testing
// ---------------------------------------------------------------------------
describe("Turn Branching & Error Integration Testing (Session 4)", () => {
  // Setup standard mock dependencies
  class MockStorage implements StorageEngine {
    readonly store = new Map<string, Map<string, SessionTurnState>>();
    async loadState(sessionId: string, turnKey: string): Promise<SessionTurnState | null> {
      return this.store.get(sessionId)?.get(turnKey) ?? null;
    }
    async saveState(sessionId: string, turnKey: string, state: SessionTurnState): Promise<void> {
      if (!this.store.has(sessionId)) this.store.set(sessionId, new Map());
      this.store.get(sessionId)!.set(turnKey, state);
    }
    async resetSession(sessionId: string): Promise<void> { this.store.delete(sessionId); }
    async deleteSession(sessionId: string): Promise<void> { this.store.delete(sessionId); }
    async listSessions(): Promise<string[]> { return [...this.store.keys()]; }
    async exportSession(sessionId: string): Promise<Record<string, SessionTurnState>> { return {}; }
    async importSession(sessionId: string, data: Record<string, SessionTurnState>): Promise<void> {}
  }

  interface MockLlmResponse { content: string; toolCalls?: LlmToolCall[]; }

  class MockLlm implements LlmClient {
    private queue: MockLlmResponse[];
    readonly optionsCalled: CompletionOptions[] = [];
    constructor(responses: MockLlmResponse[]) {
      this.queue = [...responses];
    }
    async complete(options: CompletionOptions): Promise<CompletionResponse> {
      this.optionsCalled.push(options);
      const r = this.queue.shift() ?? { content: "default response" };
      return { content: r.content, toolCalls: r.toolCalls };
    }
  }

  class EvalSandboxInterpreter implements SandboxInterpreter {
    async run(
      code: string,
      state: Record<string, any>,
      hiddenState: Record<string, any>,
      _config: SandboxConfig
    ): Promise<SandboxResult> {
      try {
        const fn = new Function("state", "hiddenState", code);
        fn(state, hiddenState);
        return { success: true };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
  }

  const engineConfig: EngineConfig = {
    graphConfig: {
      maxIterations: 3,
      bundleLlm: { summary: false, plan: false, cleanup: false },
      periodicIntervals: { summary: 0, plan: 0, cleanup: 0 },
    },
    sandboxConfig: {
      maxDepth: 3,
      maxWidth: 5,
      maxStringLength: 10,
      timeoutMs: 100,
    },
    mainModel: "mock-model",
  };

  // --- Swipe/Retry test ---

  it("should successfully rollback to a previous state when a client swipe/retry occurs", async () => {
    const storage = new MockStorage();
    
    // First turn: mutates state.counter to 1
    const llm1 = new MockLlm([
      {
        content: "",
        toolCalls: [{
          id: "t1",
          name: "execute_code_sandbox",
          arguments: JSON.stringify({ code: "state.counter = 1;" }),
        }],
      },
      { content: "Turn 1 finished." },
    ]);
    const engine1 = new RabeccaCoreEngine(engineConfig, storage, llm1, new EvalSandboxInterpreter());
    const res1 = await engine1.processRequest({
      queryParams: { session_id: "sess-swipe" },
      messages: [
        { role: "system", content: "You are a helpful companion." },
        { role: "user", content: "Init counter" },
      ],
    });

    const stateAfterTurn1 = await storage.loadState("sess-swipe", res1.turnKey);
    expect(stateAfterTurn1!.gameState.state.counter).toBe(1);

    // Second turn: mutates state.counter to 2
    const llm2 = new MockLlm([
      {
        content: "",
        toolCalls: [{
          id: "t2",
          name: "execute_code_sandbox",
          arguments: JSON.stringify({ code: "state.counter = 2;" }),
        }],
      },
      { content: "Turn 2 finished." },
    ]);
    const engine2 = new RabeccaCoreEngine(engineConfig, storage, llm2, new EvalSandboxInterpreter());
    const res2 = await engine2.processRequest({
      queryParams: { session_id: "sess-swipe" },
      messages: [
        { role: "system", content: "You are a helpful companion." },
        { role: "user", content: "Init counter" },
        { role: "assistant", content: res1.content },
        { role: "user", content: "Increment counter" },
      ],
    });

    const stateAfterTurn2 = await storage.loadState("sess-swipe", res2.turnKey);
    expect(stateAfterTurn2!.gameState.state.counter).toBe(2);

    // Third turn (Swipe simulation):
    // The user swipes/retries the second turn.
    // They send "Different second command" but the history omits res2.content and carries res1.content as the latest assistant message.
    // Therefore, the engine extracts res1.turnKey as prevTurnKey, loads the state of turn 1 (counter: 1), and mutates counter to 99.
    const llmSwipe = new MockLlm([
      {
        content: "",
        toolCalls: [{
          id: "t3",
          name: "execute_code_sandbox",
          arguments: JSON.stringify({ code: "state.counter = 99;" }),
        }],
      },
      { content: "Turn 3 swiped finished." },
    ]);
    const engineSwipe = new RabeccaCoreEngine(engineConfig, storage, llmSwipe, new EvalSandboxInterpreter());
    const resSwipe = await engineSwipe.processRequest({
      queryParams: { session_id: "sess-swipe" },
      messages: [
        { role: "system", content: "You are a helpful companion." },
        { role: "user", content: "Init counter" },
        { role: "assistant", content: res1.content }, // ONLY turn 1 assistant response is in history (Turn 2 was swiped away)
        { role: "user", content: "Different second command" },
      ],
    });

    // The saved state for this swiped turn should have rolled back to turn 1 base (counter = 1) before applying the mutation (counter = 99)
    const stateAfterSwipe = await storage.loadState("sess-swipe", resSwipe.turnKey);
    expect(stateAfterSwipe!.gameState.state.counter).toBe(99);

    // Verify turn key of the swiped branch is distinct
    expect(resSwipe.turnKey).not.toBe(res2.turnKey);

    // Verify turn history for Turn 2 (counter = 2) is still in storage under res2.turnKey (non-destructive branching)
    const stateTurn2Direct = await storage.loadState("sess-swipe", res2.turnKey);
    expect(stateTurn2Direct!.gameState.state.counter).toBe(2);
  });

  // --- Sandbox Failure / Rollback test ---

  it("should rollback variable mutations and feed the error output back to the LLM on sandbox failure", async () => {
    const storage = new MockStorage();
    // We queue 3 LLM calls:
    // 1. LLM issues execution that fails constraints check (string length limit: 10)
    // 2. LLM receives the error and tries a valid script
    // 3. LLM completes the conversation
    const llm = new MockLlm([
      {
        content: "",
        toolCalls: [{
          id: "call-fail",
          name: "execute_code_sandbox",
          arguments: JSON.stringify({ code: "state.title = 'A very long string exceeding limit'; state.temp = 5;" }),
        }],
      },
      {
        content: "",
        toolCalls: [{
          id: "call-success",
          name: "execute_code_sandbox",
          arguments: JSON.stringify({ code: "state.title = 'Short'; state.temp = 10;" }),
        }],
      },
      { content: "Success!" },
    ]);

    const engine = new RabeccaCoreEngine(engineConfig, storage, llm, new EvalSandboxInterpreter());
    await engine.processRequest({
      queryParams: { session_id: "sess-sandbox-fail" },
      messages: [
        { role: "system", content: "You are a helpful companion." },
        { role: "user", content: "Run scripts" },
      ],
    });

    // Verify the LLM options called:
    // - Call 0: first main prompt
    // - Call 1: tool results sent to LLM. Verify that the output of "call-fail" was an error message
    const toolMsgSent = llm.optionsCalled[1].messages.find(m => m.role === "tool" && m.tool_call_id === "call-fail");
    expect(toolMsgSent).toBeDefined();
    expect(toolMsgSent!.content).toContain("limit exceeded"); // constraint violation error

    // Verify the state at the end:
    // state.title should be 'Short', state.temp should be 10.
    // The failed script's mutation `state.temp = 5` should have been completely discarded/rolled back.
    const finalTurnKey = calculateTurnKey("sess-sandbox-fail", "Run scripts", "");
    const saved = await storage.loadState("sess-sandbox-fail", finalTurnKey);
    expect(saved).not.toBeNull();
    expect(saved!.gameState.state.title).toBe("Short");
    expect(saved!.gameState.state.temp).toBe(10);
  });

  // --- Integration Verification: Staggered Triggers & Bundling across sequence boundaries ---

  it("should trigger periodic maintenance nodes correctly across turns according to staggered formula", async () => {
    const storage = new MockStorage();

    // Setup engine with intervals: plan=3, summary=5, cleanup=10
    const periodicConfig: EngineConfig = {
      ...engineConfig,
      graphConfig: {
        maxIterations: 3,
        bundleLlm: { summary: false, plan: false, cleanup: false },
        periodicIntervals: { summary: 5, plan: 3, cleanup: 10 },
      },
    };

    // We will simulate 4 sequential turns:
    // - Turn 1: plan fires standalone (0 % 3 = 0).
    // - Turn 2: nothing fires.
    // - Turn 3: nothing fires.
    // - Turn 4: plan and summary fire (plan: 3%3=0, summary: 5%5=0).
    
    // We define a spy LLM to track how many times it was called and with which system prompts/tools
    const llmCalls: { model: string; systemPrompt: string; toolsLength?: number }[] = [];
    class SpyLlm implements LlmClient {
      async complete(options: CompletionOptions): Promise<CompletionResponse> {
        const sysMsg = options.messages.find(m => m.role === "system")?.content ?? "";
        llmCalls.push({
          model: options.model,
          systemPrompt: sysMsg,
          toolsLength: options.tools?.length,
        });
        // Mock a toolless response to keep it simple
        return { content: "OK response" };
      }
    }
    const spyLlm = new SpyLlm();
    const engine = new RabeccaCoreEngine(periodicConfig, storage, spyLlm, new FunctionSandboxInterpreter());

    // Send Turn 1
    llmCalls.length = 0;
    const res1 = await engine.processRequest({
      queryParams: { session_id: "sess-stagger" },
      messages: [
        { role: "system", content: "System base." },
        { role: "user", content: "Turn 1 request" },
      ],
    });
    // Turn 1: Plan fires standalone. Should have 2 calls total (1 for standalone plan, 1 for main LLM).
    expect(llmCalls).toHaveLength(2);
    expect(llmCalls[0].systemPrompt).toContain("quest planner"); // standalone plan prompt
    expect(llmCalls[1].systemPrompt).toContain("System base."); // main system prompt

    // Send Turn 2
    llmCalls.length = 0;
    const res2 = await engine.processRequest({
      queryParams: { session_id: "sess-stagger" },
      messages: [
        { role: "system", content: "System base." },
        { role: "user", content: "Turn 1 request" },
        { role: "assistant", content: res1.content },
        { role: "user", content: "Turn 2 request" },
      ],
    });
    // Turn 2: Nothing fires. Should have 1 call total (main LLM only).
    expect(llmCalls).toHaveLength(1);
    expect(llmCalls[0].systemPrompt).toContain("System base.");

    // Send Turn 3
    llmCalls.length = 0;
    const res3 = await engine.processRequest({
      queryParams: { session_id: "sess-stagger" },
      messages: [
        { role: "system", content: "System base." },
        { role: "user", content: "Turn 1 request" },
        { role: "assistant", content: res1.content },
        { role: "user", content: "Turn 2 request" },
        { role: "assistant", content: res2.content },
        { role: "user", content: "Turn 3 request" },
      ],
    });
    // Turn 3: Nothing fires. Should have 1 call total (main LLM only).
    expect(llmCalls).toHaveLength(1);

    // Send Turn 4
    llmCalls.length = 0;
    await engine.processRequest({
      queryParams: { session_id: "sess-stagger" },
      messages: [
        { role: "system", content: "System base." },
        { role: "user", content: "Turn 1 request" },
        { role: "assistant", content: res1.content },
        { role: "user", content: "Turn 2 request" },
        { role: "assistant", content: res2.content },
        { role: "user", content: "Turn 3 request" },
        { role: "assistant", content: res3.content },
        { role: "user", content: "Turn 4 request" },
      ],
    });
    // Turn 4: Both plan and summary fire standalone. Should have 3 calls total (1 summary, 1 plan, 1 main LLM).
    expect(llmCalls).toHaveLength(3);
    expect(llmCalls[0].systemPrompt).toContain("narrative summarizer");
    expect(llmCalls[1].systemPrompt).toContain("quest planner");
    expect(llmCalls[2].systemPrompt).toContain("System base.");
  });
});


