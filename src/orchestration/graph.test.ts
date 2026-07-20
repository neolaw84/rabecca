import { describe, it, expect, vi, beforeEach } from "vitest";
import { orchestrateTurn } from "./graph.js";
import { BaseSessionStorage } from "../storage/base.js";
import { LLMClient } from "../llm/client.js";
import type { StateBundle, SessionMetadata } from "../types/session.js";
import type { RabeccaConfig } from "../types/config.js";

// Mock Session Storage
class MockStorage extends BaseSessionStorage {
  public savedTurns: Record<string, { before: StateBundle; after: StateBundle; metadata: SessionMetadata }> = {};

  async getBeforeState(prev_turn_key: string | null): Promise<StateBundle> {
    if (prev_turn_key && this.savedTurns[prev_turn_key]) {
      return this.savedTurns[prev_turn_key].after;
    }
    return { state: {}, plan: [], summary: "" };
  }

  async saveTurn(
    turn_key: string,
    before_state: StateBundle,
    after_state: StateBundle,
    metadata: SessionMetadata
  ): Promise<void> {
    this.savedTurns[turn_key] = {
      before: before_state,
      after: after_state,
      metadata,
    };
  }

  async reset(): Promise<void> {}
  async delete(): Promise<void> {}
  async importData(): Promise<void> {}
  async getAllTurns(): Promise<Record<string, any>> {
    return this.savedTurns;
  }
}

// Helper to create a test configuration
function createTestConfig(overrides?: Partial<RabeccaConfig>): RabeccaConfig {
  return {
    session: {
      num_states_to_track: 32,
      storage_dir: "data/states",
      storage_engine: "json",
    },
    sandbox: {
      timeout_seconds: 5.0,
    },
    orchestration: {
      max_iterations: 3, // Low max iterations for testing limit behavior
      plan: {
        trigger_type: "periodic",
        interval_turns: 10,
        plan_offset: 0,
        bundle_llm: true,
        llm: {
          model: "google/gemini-2.5-flash",
          base_url: "https://openrouter.ai/api/v1/chat/completions",
          temperature: 0.2,
        },
      },
      summary: {
        trigger_type: "periodic",
        interval_turns: 10,
        plan_summary_gap: 5,
        bundle_llm: true,
        summary_target_words: 250,
        llm: {
          model: "google/gemini-2.5-flash",
          base_url: "https://openrouter.ai/api/v1/chat/completions",
          temperature: 0.3,
        },
      },
      cleanup: {
        trigger_type: "periodic",
        interval_turns: 15,
        plan_cleanup_gap: 7,
        bundle_llm: false,
        llm: {
          model: "google/gemini-2.5-flash",
          base_url: "https://openrouter.ai/api/v1/chat/completions",
          temperature: 0.1,
        },
      },
    },
    llm: {
      default_model: "google/gemini-2.5-flash",
      base_url: "https://openrouter.ai/api/v1/chat/completions",
      include_reasoning: true,
      reasoning_format: "Open-Router",
    },
    ...overrides,
  };
}

describe("Orchestration Graph Engine", () => {
  let mockStorage: MockStorage;
  let mockLlmClient: any;

  beforeEach(() => {
    mockStorage = new MockStorage("test-session");
    mockLlmClient = {
      createCompletion: vi.fn(),
    };
  });

  it("completes standard turn without tool loops", async () => {
    const config = createTestConfig();
    const beforeState: StateBundle = { state: { hp: 100 }, plan: [], summary: "" };
    const beforeMetadata: SessionMetadata = {
      last_summary_turn: 0,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    };

    // Mock LLM response with simple content and no tools called
    mockLlmClient.createCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            role: "assistant",
            content: "You walk into the tavern.",
          },
        },
      ],
    });

    const result = await orchestrateTurn({
      sessionId: "test-session",
      turnKey: "turn_key_001",
      turnNumber: 1,
      messages: [{ role: "user", content: "Hello" }],
      storage: mockStorage,
      beforeState,
      beforeMetadata,
      config,
      llmClient: mockLlmClient as unknown as LLMClient,
    });

    expect(result.assistantContent).toBe("You walk into the tavern.");
    expect(mockLlmClient.createCompletion).toHaveBeenCalledTimes(1);
    expect(mockStorage.savedTurns["turn_key_001"]).toBeDefined();
  });

  it("executes standalone SummaryNode when summary periodic trigger is fired and bundle_llm=false", async () => {
    const config = createTestConfig();
    // Turn summary standalone
    config.orchestration.summary.bundle_llm = false;
    // Turn 5 triggers summary standalone when summaryGap = 5, offset = 0, interval = 10
    // formula: 5 >= 5 && (5 - 5) % 10 === 0 -> true

    const beforeState: StateBundle = { state: {}, plan: [], summary: "Initial summary" };
    const beforeMetadata: SessionMetadata = {
      last_summary_turn: 0,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    };

    // First call is SummaryNode standalone LLM call
    mockLlmClient.createCompletion.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: "They discovered a secret door.",
          },
        },
      ],
    });

    // Second call is Main Roleplay LLM call
    mockLlmClient.createCompletion.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: "You see a secret door in front of you.",
          },
        },
      ],
    });

    const result = await orchestrateTurn({
      sessionId: "test-session",
      turnKey: "turn_key_005",
      turnNumber: 5,
      messages: [{ role: "user", content: "Look around" }],
      storage: mockStorage,
      beforeState,
      beforeMetadata,
      config,
      llmClient: mockLlmClient as unknown as LLMClient,
    });

    expect(result.afterState.summary).toBe("Initial summary\n\nThey discovered a secret door.");
    expect(result.afterMetadata.last_summary_turn).toBe(5);
    expect(mockLlmClient.createCompletion).toHaveBeenCalledTimes(2);
  });

  it("discrepancy verification: does NOT run standalone SummaryNode if summary.trigger_type is 'disabled'", async () => {
    const config = createTestConfig();
    config.orchestration.summary.bundle_llm = false;
    config.orchestration.summary.trigger_type = "disabled"; // Deactivated

    const beforeState: StateBundle = { state: {}, plan: [], summary: "Initial summary" };
    const beforeMetadata: SessionMetadata = {
      last_summary_turn: 0,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    };

    // Only 1 LLM call (Main Roleplay) should happen if SummaryNode is disabled
    mockLlmClient.createCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            role: "assistant",
            content: "Roleplay response only.",
          },
        },
      ],
    });

    const result = await orchestrateTurn({
      sessionId: "test-session",
      turnKey: "turn_key_005",
      turnNumber: 5,
      messages: [{ role: "user", content: "Look around" }],
      storage: mockStorage,
      beforeState,
      beforeMetadata,
      config,
      llmClient: mockLlmClient as unknown as LLMClient,
    });

    // Expecting summary to remain untouched and only 1 LLM call to be made
    expect(result.afterState.summary).toBe("Initial summary");
    expect(result.afterMetadata.last_summary_turn).toBe(0);
    expect(mockLlmClient.createCompletion).toHaveBeenCalledTimes(1);
  });

  it("handles recursive tool-calling and caps at max_iterations limit", async () => {
    const config = createTestConfig();
    config.orchestration.max_iterations = 2; // Low limit to test capping easily

    const beforeState: StateBundle = { state: { hp: 100 }, plan: [], summary: "" };
    const beforeMetadata: SessionMetadata = {
      last_summary_turn: 0,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    };

    // Iteration 1: Calls execute_code_sandbox tool
    mockLlmClient.createCompletion.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: "Using a tool to heal.",
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: {
                  name: "execute_code_sandbox",
                  arguments: JSON.stringify({ code: "state.hp = 100;" }),
                },
              },
            ],
          },
        },
      ],
    });

    // Iteration 2 (Cap reached): Returns final roleplay response, tools parameter should be undefined in this call
    mockLlmClient.createCompletion.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: "You are fully healed.",
          },
        },
      ],
    });

    const result = await orchestrateTurn({
      sessionId: "test-session",
      turnKey: "turn_key_limit",
      turnNumber: 1,
      messages: [{ role: "user", content: "Heal me" }],
      storage: mockStorage,
      beforeState,
      beforeMetadata,
      config,
      llmClient: mockLlmClient as unknown as LLMClient,
    });

    expect(result.assistantContent).toBe("You are fully healed.");
    expect(mockLlmClient.createCompletion).toHaveBeenCalledTimes(2);

    // Verify tools configuration on second call was undefined (budget exhausted)
    const secondCallArgs = mockLlmClient.createCompletion.mock.calls[1][0];
    expect(secondCallArgs.tools).toBeUndefined();
  });
});
