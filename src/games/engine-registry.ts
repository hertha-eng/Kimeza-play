/**
 * Central registry for game engines.
 * Register each implemented game once at application startup. Platform
 * services resolve engines here instead of importing game-specific modules.
 */

import { validateGameEngineAdapter, type GameEngineAdapter } from "./engine-contract.ts";

const adapters = new Map<string, GameEngineAdapter>();

export function registerGameEngine(adapter: GameEngineAdapter): void {
  const issues = validateGameEngineAdapter(adapter);
  if (issues.length > 0) {
    throw new Error('Invalid game engine "' + adapter.gameCode + '": ' + issues.join(" "));
  }
  if (adapters.has(adapter.gameCode)) {
    throw new Error('A game engine is already registered for "' + adapter.gameCode + '".');
  }
  adapters.set(adapter.gameCode, adapter);
}

export function getGameEngine<TAdapter extends GameEngineAdapter = GameEngineAdapter>(
  gameCode: string,
): TAdapter | null {
  return (adapters.get(gameCode) as TAdapter | undefined) ?? null;
}

export function listRegisteredGameEngines(): readonly string[] {
  return [...adapters.keys()].sort();
}
