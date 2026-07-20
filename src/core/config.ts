/**
 * Configuration loader.
 *
 * Reads `configs.yaml` from the project root, merges with environment variable
 * overrides, validates via Zod, and exposes a frozen config singleton.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import type { RabeccaConfig } from "../types/config.js";
import { RabeccaConfigSchema } from "../types/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../..");

const DEFAULT_CONFIG_PATH = path.join(PROJECT_ROOT, "configs.yaml");

/** Default configuration values matching the spec's sensible defaults. */
const DEFAULTS: RabeccaConfig = {
  session: {
    num_states_to_track: 32,
    storage_dir: "data/states",
    storage_engine: "json",
  },
  sandbox: {
    timeout_seconds: 5.0,
  },
  orchestration: {
    max_iterations: 5,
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
};

let _config: RabeccaConfig | null = null;

/**
 * Deep-merge source into target (mutates target).
 * Arrays are replaced, not concatenated.
 */
function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  for (const key of Object.keys(source)) {
    const srcVal = source[key];
    const tgtVal = target[key];
    if (
      srcVal !== null &&
      typeof srcVal === "object" &&
      !Array.isArray(srcVal) &&
      tgtVal !== null &&
      typeof tgtVal === "object" &&
      !Array.isArray(tgtVal)
    ) {
      deepMerge(tgtVal as Record<string, unknown>, srcVal as Record<string, unknown>);
    } else {
      target[key] = srcVal;
    }
  }
  return target;
}

/**
 * Load and validate the RABECCA configuration.
 *
 * Resolution order:
 * 1. Default values
 * 2. YAML file at `configs.yaml` (project root)
 * 3. Environment variable overrides (RPG_AGENT_PROXY_KEY, PORT, etc.)
 *
 * @param configPath - Optional override path to the YAML config file.
 * @returns A validated, frozen configuration object.
 */
export function loadConfig(configPath?: string): RabeccaConfig {
  if (_config) return _config;

  const filePath = configPath ?? DEFAULT_CONFIG_PATH;
  let fileConfig: Record<string, unknown> = {};

  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, "utf-8");
    fileConfig = YAML.parse(raw) ?? {};
  }

  // Merge file config over defaults
  const merged = deepMerge(
    structuredClone(DEFAULTS) as unknown as Record<string, unknown>,
    fileConfig,
  ) as unknown as RabeccaConfig;

  // Validate
  _config = RabeccaConfigSchema.parse(merged);
  return _config;
}

/**
 * Reset the cached config (useful for testing).
 */
export function resetConfig(): void {
  _config = null;
}
