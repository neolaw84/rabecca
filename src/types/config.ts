/**
 * Configuration types matching the YAML config structure.
 */

import { z } from "zod";

// ─── Trigger Types ────────────────────────────────────────────────────────────

export type TriggerType = "periodic" | "disabled";

// ─── Storage Engine ───────────────────────────────────────────────────────────

export type StorageEngineType = "json" | "sqlite" | "postgres";

// ─── LLM Provider ─────────────────────────────────────────────────────────────

export interface LLMProviderConfig {
  model: string;
  base_url: string;
  temperature: number;
}

// ─── Orchestration Node Config ────────────────────────────────────────────────

export interface NodeConfig {
  trigger_type: TriggerType;
  interval_turns: number;
  bundle_llm: boolean;
  llm: LLMProviderConfig;
}

export interface PlanNodeConfig extends NodeConfig {
  plan_offset: number;
}

export interface SummaryNodeConfig extends NodeConfig {
  plan_summary_gap: number;
  summary_target_words: number;
}

export interface CleanupNodeConfig extends NodeConfig {
  plan_cleanup_gap: number;
}

export interface OrchestrationConfig {
  max_iterations: number;
  plan: PlanNodeConfig;
  summary: SummaryNodeConfig;
  cleanup: CleanupNodeConfig;
}

// ─── Top-Level Config ─────────────────────────────────────────────────────────

export interface SessionConfig {
  num_states_to_track: number;
  storage_dir: string;
  storage_engine: StorageEngineType;
}

export interface SandboxConfig {
  timeout_seconds: number;
}

export interface LLMConfig {
  default_model: string;
  base_url: string;
  include_reasoning: boolean;
  reasoning_format: string;
}

export interface RabeccaConfig {
  session: SessionConfig;
  sandbox: SandboxConfig;
  orchestration: OrchestrationConfig;
  llm: LLMConfig;
}

// ─── Zod Schemas for Validation ───────────────────────────────────────────────

export const LLMProviderConfigSchema = z.object({
  model: z.string(),
  base_url: z.string().url(),
  temperature: z.number().min(0).max(2),
});

export const NodeConfigSchema = z.object({
  trigger_type: z.enum(["periodic", "disabled"]),
  interval_turns: z.number().int().positive(),
  bundle_llm: z.boolean(),
  llm: LLMProviderConfigSchema,
});

export const PlanNodeConfigSchema = NodeConfigSchema.extend({
  plan_offset: z.number().int().min(0),
});

export const SummaryNodeConfigSchema = NodeConfigSchema.extend({
  plan_summary_gap: z.number().int().min(0),
  summary_target_words: z.number().int().positive(),
});

export const CleanupNodeConfigSchema = NodeConfigSchema.extend({
  plan_cleanup_gap: z.number().int().min(0),
});

export const OrchestrationConfigSchema = z.object({
  max_iterations: z.number().int().positive(),
  plan: PlanNodeConfigSchema,
  summary: SummaryNodeConfigSchema,
  cleanup: CleanupNodeConfigSchema,
});

export const SessionConfigSchema = z.object({
  num_states_to_track: z.number().int().positive(),
  storage_dir: z.string(),
  storage_engine: z.enum(["json", "sqlite", "postgres"]),
});

export const SandboxConfigSchema = z.object({
  timeout_seconds: z.number().positive(),
});

export const LLMConfigSchema = z.object({
  default_model: z.string(),
  base_url: z.string().url(),
  include_reasoning: z.boolean(),
  reasoning_format: z.string(),
});

export const RabeccaConfigSchema = z.object({
  session: SessionConfigSchema,
  sandbox: SandboxConfigSchema,
  orchestration: OrchestrationConfigSchema,
  llm: LLMConfigSchema,
});
