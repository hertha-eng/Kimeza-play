/**
 * Server runtime engine registration.
 *
 * Keep this bootstrap separate from the generic registry so tests and tools
 * can construct isolated registries without activating production adapters.
 * The Edge Function imports this module before resolving a pinned engine.
 */
import { ludoServerEngine } from "./ludo-server-engine.ts";
import { registerServerGameEngine } from "./server-engine-registry.ts";

registerServerGameEngine(ludoServerEngine);
