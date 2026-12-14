# Kimeza Play — Phase 3 Design Decisions

**Status:** Capacity-policy helper and automated tests committed; local verification pending; no room/runtime database migration deployed  
**Branch:** `feature/universal-game-architecture-phase-3`

## 1. Player-count model: three independent limits

Kimeza Play must support the full range of games in its catalogue, including games that may involve many participants. The platform must not assume a universal two-player or four-player ceiling.

### A. Game-rule limits

Each versioned game configuration defines:
- `minPlayers`: the minimum valid player count.
- `maxPlayers`: a finite rules maximum, or `null` when the game has no fixed rules maximum.
- Any additional mode-specific constraints (for example, team sizes, number of teams, or role requirements).

A game maximum is a rules constraint, not a database storage convenience. A null maximum must remain null in the game configuration; it must never be silently converted to two or four.

### B. Room player capacity

Each room has an explicit, persisted player capacity, independent of the game selected for a particular activity.

- The room creator selects a capacity when creating the room, within limits enforced by the server.
- The selected capacity is the maximum number of active **player** members the room may hold.
- Watchers/spectators do not consume player slots; any spectator limit is a separate policy.
- Room joins and invitations/acceptances must enforce capacity transactionally on the server, not only in the UI.
- The room capacity applies across activities in that room and remains stable while an activity is being prepared or played. Capacity changes, if later supported, must not invalidate an active match or exceed the server policy.
- Existing rooms need a safe migration backfill based on verified current room data and a documented default policy. Do not invent a numeric default before reviewing room creation flows and expected usage.

### C. Platform and game operational ceilings

The platform must also enforce a technical safety ceiling so an organiser cannot request an arbitrarily large room that the service cannot support.

- The ceiling must be configurable by deployment/platform policy, not hard-coded into every game's rules.
- A game may have a lower operational ceiling where its engine, realtime model, or interface cannot safely support the full room capacity.
- The selected room capacity must not exceed either applicable ceiling.
- Do not choose a numeric ceiling until load/performance testing and expected catalogue use justify it. The ceiling must be explicit, documented, and server-enforced.

## 2. Effective activity and match limits

For a selected game and room, the maximum number of players allowed in one activity is:

`effectiveMaxPlayers = min(roomPlayerCapacity, gameMaxPlayers)` when the game has a finite rules maximum; otherwise it is `roomPlayerCapacity`, additionally bounded by any lower game-specific operational ceiling.

The selected participant count must also meet the game's minimum and all mode/team constraints. Only active room members with the player role may be selected.

At launch, persist a finite resolved limit in `matches.max_players`:
- finite game: the effective maximum for that game in that room;
- unbounded game: the room capacity, further reduced by a game operational ceiling if applicable.

This satisfies the live database's `matches.max_players NOT NULL` constraint without corrupting the game's actual rules configuration. The match's selected participant roster remains separately represented by `match_participants`; do not set the match maximum to a nullable game maximum or infer it from a hard-coded legacy default.

## 3. Capacity enforcement points

The eventual additive migration and server-side functions must enforce the same capacity policy at every relevant transition:
1. Room creation: validate requested capacity against platform/game-neutral policy.
2. Room join: lock the room row and reject a player join when active player slots are full.
3. Invitation creation/acceptance: when the invited role is player, reserve or atomically claim a player slot; watcher invitations do not consume player slots. Concurrent acceptances must not overfill the room.
4. Player-role assignment and changes: switching watcher to player consumes a slot; switching player to watcher releases one. Provide a server-authorized role transition (or equivalent invitation role choice) with creator/host permissions and transactional capacity checks.
5. Activity creation: selected participants must be active player members and fit the effective game/room limit.
6. Match launch: re-check room state, capacity, active player membership, game rules and the accepted/ready participant set inside the transaction.
7. Reconnection: reconnecting an existing active member must not consume a second slot.
8. Removal/leave/expiry: release a slot consistently and prevent stale membership rows from blocking capacity indefinitely.

UI validation is helpful feedback only. Server-side transactional enforcement is authoritative.

## 4. Existing room-role implementation gap

Read-only inspection of the live room RPCs and application screen found a prerequisite gap that must be resolved as part of the capacity work:

- `create_game_room_session` creates the room creator as an active player.
- `join_game_room_session` adds a joining member as a watcher.
- `invite_game_room_member` creates invitations as watchers.
- `accept_game_room_invitation` activates the invitation while preserving its watcher role.
- The live public schema has no room-member role-change RPC. The room screen currently selects only active members already marked as players and contains no watcher-to-player promotion control.
- Both room tables have RLS enabled and authenticated users have no direct table privileges, so the client cannot safely solve this by directly updating `member_role`.

Consequently, the current generic activity screen can only select members who are already active players; the existing room RPC flow does not provide the normal path for other members to become players. A secure, host-authorized role assignment/promotion path is a prerequisite for real multi-player room use, not merely a capacity enhancement. The additive backend design must support a room creator choosing player versus watcher when inviting, or a permitted host promoting/demoting a member, with capacity checked transactionally. Do not bypass RLS or grant broad direct table updates.

## 5. Existing database compatibility

The live `public.game_room_sessions` table currently has no explicit configured player-capacity column. The live `public.matches.max_players` column is `NOT NULL`, with a check requiring `min_players <= max_players`.

Therefore:
- Add a room-capacity field through an additive migration only after choosing a safe backfill/default based on existing room flows.
- Never insert `game_configs.max_players` directly into `matches.max_players` when it may be null.
- Keep game-rule limits in versioned game configuration.
- Keep active room player capacity separate from watcher count.
- Do not deploy migrations or change live data without explicit user approval.
- Preserve all existing Word Chain room and match behaviour during migration.

Legacy `matches.turn_duration_seconds` and `match_duration_seconds` are also NOT NULL. Untimed games must not inherit those defaults as game rules; timer semantics belong in versioned game settings and the generic runtime.

## 6. Universal runtime trust boundary

The client-side engine registry is a lookup and presentation aid, not a security boundary. The server must own:
- Engine/game configuration allow-list and version selection.
- Initial-state creation from verified match participants and validated settings.
- Action authorization, validation and state transition.
- State persistence and concurrency/version checks.
- Timer/deadline enforcement.
- Completion and canonical result calculation.

The client must not submit authoritative initial state, arbitrary next state, winner, score, or representation destination. The live Supabase project currently has one Edge Function (`word-chain-dictionary`) and no generic game-runtime Edge Function. The final trusted execution location (Edge Function, secured database RPC, or a carefully split combination) must be selected after reviewing the current Word Chain server path, database transaction needs, and available runtime constraints. Preserve the legacy Word Chain state shape and RPCs until the generic adapter path passes compatibility and regression tests.

## 7. Initial Phase 3 code slice

Implemented in this branch:
- `src/games/room-capacity.ts` defines requested room-capacity validation against a supplied platform ceiling.
- It counts active player members separately from watchers, invited members and departed members.
- It calculates effective activity limits from room capacity, game-rule maximum and an optional lower game operational ceiling.
- It preflights watcher-to-player promotion and rejects promotion when no player slot remains.
- `src/games/room-capacity.test.mjs` covers large room capacities, finite/unbounded games, game operational ceilings, active-player counting, promotion/demotion and invalid inputs.
- `npm test` now includes the room-capacity test file.

These are pure client-side policy helpers and test fixtures, not server authorization. The local TypeScript check and complete test suite must be run before this slice is considered verified. No database migration, live RPC replacement, or Edge Function deployment has been made.

## 8. Phase 3 implementation order and gates

1. Inspect room creation/join/invitation/role-transition RPCs and the current deployed server-function layout.
3. Define and test a pure capacity-policy helper covering finite and unbounded games, large player counts, watchers, invalid values and game-specific operational ceilings.
4. Add explicit room capacity and transactional server enforcement in an additive migration, including concurrency-safe slot claiming and safe backfill.
5. Correct generic launch to persist the resolved finite match limit and stop inserting a nullable game maximum.
6. Define a game-neutral server runtime interface and trusted execution location; do not move authoritative logic to the client.
7. Replace the Word Chain-shaped generic initial-state assumption while retaining the legacy Word Chain path.
8. Implement action validation, state persistence, idempotency/concurrency controls, realtime and reconnection.
9. Add automated tests and integration tests for room capacities larger than four, including a high-participant test fixture. Do not enable a real high-player game until its rules, engine, UI, server capacity and load behaviour are validated.

**Completion gate:** Typecheck and all automated tests pass; migration SQL is reviewed; room capacity is enforced server-side under concurrent joins/acceptances; Word Chain regressions pass; and the runtime has a documented trusted execution boundary. Live deployment and production traffic changes require separate explicit approval.
