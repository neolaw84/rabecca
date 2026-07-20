/**
 * Storage factory.
 *
 * Creates the appropriate storage engine based on configuration.
 */

import type { StorageEngineType } from "../types/config.js";
import { BaseSessionStorage } from "./base.js";
import { JsonFileStorage } from "./json-file.js";
import { SqliteStorage } from "./sqlite.js";
import { PostgresStorage } from "./postgres.js";

export interface StorageFactoryOptions {
  engine: StorageEngineType;
  sessionId: string;
  storageDir?: string;
  maxSize?: number;
  connectionString?: string;
}

/**
 * Create a storage instance for the given session and engine type.
 */
export function createStorage(options: StorageFactoryOptions): BaseSessionStorage {
  const { engine, sessionId, storageDir, maxSize, connectionString } = options;

  switch (engine) {
    case "json":
      return new JsonFileStorage(sessionId, storageDir, maxSize);
    case "sqlite":
      return new SqliteStorage(sessionId, storageDir, maxSize);
    case "postgres":
      return new PostgresStorage(sessionId, maxSize, connectionString);
    default:
      throw new Error(`Unknown storage engine: ${engine as string}`);
  }
}

/**
 * List all sessions across any storage engine.
 */
export async function listAllSessions(options: {
  engine: StorageEngineType;
  storageDir?: string;
  connectionString?: string;
}): Promise<string[]> {
  switch (options.engine) {
    case "json":
      return JsonFileStorage.listSessions(options.storageDir);
    case "sqlite":
      return SqliteStorage.listSessions(options.storageDir);
    case "postgres":
      return PostgresStorage.listSessions(options.connectionString);
    default:
      throw new Error(`Unknown storage engine: ${options.engine}`);
  }
}
