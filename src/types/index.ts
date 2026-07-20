/**
 * Core type definitions for RABECCA.
 *
 * This module re-exports all public types so consumers can do:
 *   import type { StateBundle, SessionMetadata, ... } from "@rabecca/core";
 */

export type {
  StateBundle,
  SessionMetadata,
  PlanItem,
  PlanStatus,
  TurnRecord,
  ProxyAnnotation,
} from "./session.js";

export type {
  SandboxResult,
  SandboxOptions,
} from "./sandbox.js";

export type {
  RabeccaConfig,
  StorageEngineType,
  LLMProviderConfig,
  OrchestrationConfig,
  NodeConfig,
  TriggerType,
} from "./config.js";
