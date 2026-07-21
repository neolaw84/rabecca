/**
 * Connection profile store — JSON-file persistence for LLM connection profiles.
 *
 * Profiles live in a single JSON file (default `data/profiles.json`).
 * One profile may be marked active; the chat route resolves the active
 * profile's credentials per request. Falls back to an implicit env-var
 * profile when no profiles exist (back-compat).
 *
 * NOTE: credentials are stored plaintext at rest in this pass. An
 * encrypting decorator (Electron safeStorage / OS keychain) is planned.
 */

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { ConnectionProfileSchema, type ConnectionProfile, type ProviderKind } from "../llm/providers/types.js";

interface ProfileFile {
  profiles: ConnectionProfile[];
  activeProfileId: string | null;
}

export class ProfileStore {
  private filePath: string;

  constructor(storageDir: string) {
    this.filePath = path.join(storageDir, "profiles.json");
  }

  private async readFile(): Promise<ProfileFile> {
    try {
      const raw = await fs.readFile(this.filePath, "utf-8");
      const data = JSON.parse(raw) as ProfileFile;
      return {
        profiles: data.profiles.map((p) => ConnectionProfileSchema.parse(p)),
        activeProfileId: data.activeProfileId ?? null,
      };
    } catch {
      return { profiles: [], activeProfileId: null };
    }
  }

  private async writeFile(data: ProfileFile): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(data, null, 2), "utf-8");
  }

  async list(): Promise<ConnectionProfile[]> {
    return (await this.readFile()).profiles;
  }

  async get(id: string): Promise<ConnectionProfile | null> {
    const { profiles } = await this.readFile();
    return profiles.find((p) => p.id === id) ?? null;
  }

  async getActive(): Promise<ConnectionProfile | null> {
    const { profiles, activeProfileId } = await this.readFile();
    return profiles.find((p) => p.id === activeProfileId) ?? null;
  }

  async getActiveId(): Promise<string | null> {
    return (await this.readFile()).activeProfileId;
  }

  async create(name: string, kind: ProviderKind, settings: Record<string, unknown>): Promise<ConnectionProfile> {
    const data = await this.readFile();
    const profile: ConnectionProfile = {
      id: crypto.randomUUID(),
      name,
      kind,
      settings,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      lastAuthAt: null,
    };
    data.profiles.push(profile);
    // First profile becomes active automatically
    if (!data.activeProfileId) data.activeProfileId = profile.id;
    await this.writeFile(data);
    return profile;
  }

  async update(id: string, patch: Partial<Pick<ConnectionProfile, "name" | "settings">>): Promise<ConnectionProfile | null> {
    const data = await this.readFile();
    const profile = data.profiles.find((p) => p.id === id);
    if (!profile) return null;
    if (patch.name !== undefined) profile.name = patch.name;
    if (patch.settings !== undefined) profile.settings = patch.settings;
    await this.writeFile(data);
    return profile;
  }

  async delete(id: string): Promise<boolean> {
    const data = await this.readFile();
    const before = data.profiles.length;
    data.profiles = data.profiles.filter((p) => p.id !== id);
    if (data.profiles.length === before) return false;
    if (data.activeProfileId === id) {
      data.activeProfileId = data.profiles[0]?.id ?? null;
    }
    await this.writeFile(data);
    return true;
  }

  async setActive(id: string): Promise<boolean> {
    const data = await this.readFile();
    if (!data.profiles.some((p) => p.id === id)) return false;
    data.activeProfileId = id;
    await this.writeFile(data);
    return true;
  }

  /** Update audit fields without exposing them in the public update API. */
  async markUsed(id: string): Promise<void> {
    const data = await this.readFile();
    const profile = data.profiles.find((p) => p.id === id);
    if (profile) {
      profile.lastUsedAt = new Date().toISOString();
      await this.writeFile(data);
    }
  }

  async markAuthenticated(id: string, settings: Record<string, unknown>): Promise<void> {
    const data = await this.readFile();
    const profile = data.profiles.find((p) => p.id === id);
    if (profile) {
      profile.settings = settings;
      profile.lastAuthAt = new Date().toISOString();
      await this.writeFile(data);
    }
  }
}

/**
 * Build an implicit profile from environment variables, used when no
 * profiles exist yet. Back-compat: RPG_AGENT_PROXY_KEY historically doubled
 * as the upstream LLM key; RABECCA_UPSTREAM_KEY is the dedicated override.
 */
export function envFallbackProfile(llmBaseUrl: string): ConnectionProfile | null {
  const upstreamKey = process.env.RABECCA_UPSTREAM_KEY ?? process.env.RPG_AGENT_PROXY_KEY;
  if (!upstreamKey) return null;
  return {
    id: "env-fallback",
    name: "Environment Key (fallback)",
    kind: "custom",
    settings: { base_url: llmBaseUrl, api_key: upstreamKey },
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    lastAuthAt: null,
  };
}
