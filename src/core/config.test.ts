import { describe, it, expect } from "vitest";
import { loadConfig, resetConfig } from "./config.js";

describe("loadConfig", () => {
  it("loads default config when no file exists", () => {
    resetConfig();
    const config = loadConfig("/nonexistent/path.yaml");

    expect(config.session.num_states_to_track).toBe(32);
    expect(config.session.storage_engine).toBe("json");
    expect(config.sandbox.timeout_seconds).toBe(5.0);
    expect(config.orchestration.max_iterations).toBe(5);
    expect(config.llm.default_model).toBe("google/gemini-2.5-flash");
  });

  it("validates config structure", () => {
    resetConfig();
    const config = loadConfig("/nonexistent/path.yaml");

    expect(config.orchestration.plan.trigger_type).toBe("periodic");
    expect(config.orchestration.summary.plan_summary_gap).toBe(5);
    expect(config.orchestration.cleanup.bundle_llm).toBe(false);
  });

  it("returns cached config on subsequent calls", () => {
    resetConfig();
    const config1 = loadConfig("/nonexistent/path.yaml");
    const config2 = loadConfig("/nonexistent/path.yaml");

    expect(config1).toBe(config2);
  });

  it("loads config from a real YAML file", () => {
    resetConfig();
    const config = loadConfig();

    expect(config.session.num_states_to_track).toBe(32);
    expect(config.orchestration.max_iterations).toBe(5);
    expect(config.llm.reasoning_format).toBe("Open-Router");
  });
});
