# Server-Authoritative Game Runtime

## Purpose

The client must never be the authority for a game's state, legal actions, random outcomes, completion, placements, or scores. The client may render a state and submit an intent. A trusted server runtime decides whether that intent is legal and commits the resulting transition.

## Existing compatibility boundary

- Word Chain already uses authenticated PostgreSQL RPCs that lock the match row, validate the active turn and word, update state, enforce timers, and write score-ledger entries. Keep those RPCs and the current Word Chain screen working; do not route Word Chain through the new runtime until parity tests prove an exact replacement.
- `src/games/engine-registry.ts` is a client/application registry. It is useful for UI discovery and preflight only. It is not a security boundary.
- Ludo's engine is currently a rules module, not yet a registered production adapter. Ludo remains non-launchable until its complete server runtime, lifecycle, scoring, and integration tests are ready.
- `supabase/functions/server-game-action/index.ts` now implements the authenticated generic action endpoint. It is deliberately fail-closed when an exact server adapter is not registered; no game is enabled by this endpoint alone.
- The generic activity migrations are additive branch work and have not been applied to the connected Supabase project.

## Target request flow

1. The signed-in client invokes a Supabase Edge Function with a match ID, an action intent, and a unique request/idempotency ID. It never sends a replacement game state, result, score, winner, placement, or random outcome.
2. The Edge Function validates the caller's JWT with the public/anon client and resolves the caller identity from Supabase Auth.
3. A server-only engine registry resolves the adapter using the persisted match game code and pinned engine/rules version. The client cannot choose a module, engine version, or implementation.
4. The runtime loads the authoritative match state and participant roster using a service-role client. It checks that the caller is an active player and that the match/activity is in a playable state.
5. The engine validates the submitted intent. Random or otherwise server-controlled outcomes (dice, shuffled decks, secret roles, tie-breakers) are generated on the server using the match's private HMAC-SHA256 seed stream and recorded as part of the canonical action.
6. The engine computes the next state and, when complete, a result. All outputs are schema-validated and JSON-safe before persistence.
7. A narrowly scoped, service-role-only PostgreSQL commit RPC locks the match row and atomically checks the expected state revision, request idempotency, participant eligibility, match status, and pinned versions. It then writes the canonical action/event, new state/revision, completion status, result, and score-ledger entries in one transaction.
8. The Edge Function returns a safe player-specific view. Private game information is filtered by the server adapter before returning data.

## Required persistence guarantees

- Pin an exact server engine version onto each generic activity at creation from its game configuration, then copy that immutable version to the match at launch. Rules remain pinned through the existing match `rule_version`.
- Add a monotonically increasing state revision to each generic match and an append-only action/event log with a unique request ID per match.
- Concurrent actions must serialize through a match-row lock and expected-revision check. A stale request must be rejected and the client must reload state; it must never overwrite a newer state.
- A repeated request ID must return the original committed outcome without applying the action or awarding points twice.
- A completed result and its score-ledger entries must be committed atomically by the service-role-only commit RPC. Every participant receives one result award; score type is derived from the match and destinations come only from the participant's representation snapshot locked at launch. Unrepresented play writes no organisational destination.
- The server derives the acting user from the verified JWT, never from a user ID supplied in the body.
- Server randomness is seeded at match creation and stored outside client-readable match state. Only service-role-only helpers can retrieve the seed or look up a committed request. Each request derives a distinct HMAC-SHA256 counter-mode stream from the private match seed and request ID; canonical random outcomes are retained in the append-only action log. A retry lookup occurs before stale-revision rejection so a committed request can return its original outcome even after later actions.
- Authenticated clients must not have direct write access to authoritative match state, event logs, results, or score ledger entries.
- Service-role credentials must never be included in client code or returned to clients.

## Engine adapter requirements

The server adapter contract must cover:

- stable game code plus pinned engine/rules version;
- initial state creation from the locked participant roster and validated settings;
- action-intent validation and canonical action resolution;
- server-controlled randomness where needed;
- deterministic state transition from the canonical action;
- status and terminal-result calculation;
- JSON serialization, restoration, and schema/version validation;
- viewer-specific state projection for hidden information;
- score/result mapping that is independent of organisational destination assignment.

Adapters must be pure with respect to persistence and network access. The runtime owns authentication, database transactions, idempotency, concurrency, timers, score posting, and history.

## Delivery order

1. Add and test the server adapter contract and server-only registry without changing the client registry.
2. Add pinned engine metadata, append-only action/event persistence, and the service-role-only atomic commit RPC.
3. **Implemented in branch:** Add the authenticated Edge Function and strict request/response validation. `server-game-action` derives actor identity from the verified JWT, rejects client-supplied state/results/scores/identity, verifies the locked roster and pinned versions, resolves only an exact server adapter, uses the private match seed for HMAC-SHA256 random draws, checks the service-role-only idempotency lookup before stale-revision rejection, calls the atomic commit RPC, and returns a player-specific state projection. Static security-contract tests are included in `npm test`. The endpoint currently returns `ENGINE_NOT_REGISTERED` for all games because no production server adapter has been registered yet. It has not been deployed.
4. **Next:** Adapt Ludo as the first non-Word-Chain server engine, then add adversarial/concurrency/idempotency tests. Keep its catalogue implementation status incomplete until every gate passes.
5. Prove Word Chain parity separately before considering any migration of its existing RPC path.
6. Only then connect the client gameplay UI to the server action endpoint.

## Explicit non-goals

- Do not deploy an Edge Function or apply a migration to the live Supabase project without approval.
- Do not expose a generic client-callable RPC that accepts arbitrary game state, results, scores, or winners.
- Do not enable incomplete games merely because an engine module exists.
- Do not change room membership, capacity, representation, or Word Chain behaviour as part of the engine runtime foundation.
