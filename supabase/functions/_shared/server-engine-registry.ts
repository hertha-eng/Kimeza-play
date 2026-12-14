/**
 * Server-only engine registry.
 *
 * Engine and rules versions are exact-match keys. There is deliberately no
 * fallback to a newer adapter: old matches must execute under their pinned
 * implementation or be rejected for an explicit migration.
 */
import {
  validateServerGameEngineAdapter,
  type ServerGameEngineAdapter,
} from "./server-engine-contract.ts";

const adapters = new Map<string, ServerGameEngineAdapter>();

function key(gameCode: string, engineVersion: string, rulesVersion: string): string {
  return gameCode + "@" + engineVersion + "#" + rulesVersion;
}

export function registerServerGameEngine(adapter: ServerGameEngineAdapter): void {
  const issues = validateServerGameEngineAdapter(adapter);
  if (issues.length) {
    throw new Error('Invalid server game engine "' + adapter.gameCode + '": ' + issues.join(" "));
  }
  const registryKey = key(adapter.gameCode, adapter.engineVersion, adapter.rulesVersion);
  if (adapters.has(registryKey)) {
    throw new Error('A server engine is already registered for "' + registryKey + '".');
  }
  adapters.set(registryKey, adapter);
}

export function getServerGameEngine(
  gameCode: string,
  engineVersion: string,
  rulesVersion: string,
): ServerGameEngineAdapter | null {
  return adapters.get(key(gameCode, engineVersion, rulesVersion)) ?? null;
}

export function listServerGameEngines(): readonly string[] {
  return [...adapters.keys()].sort();
}

/** Test/process isolation helper; never expose this through an HTTP endpoint. */
export function clearServerGameEnginesForTests(): void {
  adapters.clear();
}
