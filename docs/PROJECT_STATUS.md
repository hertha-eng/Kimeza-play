# Kimeza Play — Persistent Project Status

**Repository:** https://github.com/hertha-eng/Kimeza-play  
**Local folder (current Mac workflow):** `/Users/farmyard/Progress/Kimeza-play`  
**Current branch:** `feature/universal-game-architecture-phase-2`  
**Product scope:** Rotary and Rotaract club members only.  
**Immediate priority:** Finish universal platform architecture and testing without breaking existing Word Chain behaviour.

## Non-negotiable product rules
1. The platform is exclusively for Rotary / Rotaract clubs, not public/open gaming.
2. Club registration is through invitation codes and/or admin-approved membership requests.
3. Club admins can dismiss members and transfer members to another club.
4. Personal game history remains permanently attached to the user's account.
5. Points credited to an old club remain with that club after a transfer; they do not transfer to the new club's leaderboard.
6. Before each match, every player must explicitly choose and confirm Buddy Group, club, zone, district, or casual/unrepresented play.
7. The representation destination is verified by the server and locked for that match.
8. Casual/unrepresented play never credits organisational leaderboards.
9. SMS verification is deferred for cost reasons.
10. Team play remains unavailable until game-specific team rules and assignment are configured and validated.
11. Future games may support more than four players. Player counts must be configuration-driven, separate from operational room capacity.\n12. A valid room-capacity policy is a mandatory platform-admin setup requirement; room creation must fail closed until it is configured and activated.

## Architecture already present
- Catalogue contains 28 games in four categories.
- `src/games/game-config.ts` holds game-specific capabilities and launchability.
- `src/games/room-types.ts` contains shared room contracts.
- `src/games/activity-contract.ts` defines generic activities, participants, representation, teams, validation, and effective player limits.
- `src/games/engine-contract.ts` defines the universal engine adapter.
- `src/games/engine-registry.ts` is the central engine registry.
- Generic activity migrations/RPCs exist under `supabase/migrations/`.
- Word Chain is currently the only launchable game and remains configured for exactly two players.
- Ludo has a rules engine but is not yet fully integrated/launchable. Do not enable it prematurely.
- Generic launch SQL still contains Word Chain-specific initial-state assumptions; this is planned for Phase 3.
- Legacy Word Chain challenge/finalisation flows must remain functional until generic equivalents are tested.
- Room screen currently polls for updates every 2.5 seconds; realtime/reconnect work is later.

## Phase history

### Phase 1 — Universal architecture foundation
Branch: `feature/universal-game-architecture-phase-1`  
PR: https://github.com/hertha-eng/Kimeza-play/pull/1  
Implemented:
- Universal engine adapter contract.
- Central engine registry with duplicate/adapter validation.
- Registry tests and architecture documentation.
- Test scripts consolidated under `npm test`.

**Local verification reported by user:** `npm run typecheck` passed; `npm test` passed 28 tests (Ludo 16, activity 8, architecture 4). Node emitted MODULE_TYPELESS warnings only; these were not test failures.

### Phase 2 — Universal rooms and multiplayer (in progress)
Branch: `feature/universal-game-architecture-phase-2`  
PR: https://github.com/hertha-eng/Kimeza-play/pull/2  
Implemented in branch:
- Effective participant-limit helper in `activity-contract.ts`.
- Room UI allows selecting multiple active room players before creating an activity.
- Participant selection respects configured min/max and active room capacity.
- Tests cover finite/unbounded limits, invalid capacity, and an eight-player generic activity contract.
- Word Chain remains 2-player; the eight-player test does not make Word Chain or Ludo multiplayer.

**Local verification status (2026-12-14):** After pulling lifecycle corrections, the user confirmed `npm run typecheck` passes with no errors and `npm test` passes all 32 tests (Ludo 16, activity 12, architecture 4), with `TEST_EXIT_CODE=0`. Node MODULE_TYPELESS_PACKAGE_JSON warnings are non-fatal.

**Live Supabase verification (2026-12-14):** The linked `Kimeza-play` project is active and healthy. Its applied migration history currently ends at `20261128095535`; the generic game-activity migrations dated 2026-12-11 in the repository are not yet applied to the live project. The live database does not currently expose `confirm_game_activity_representation`. The membership/organisation tables and the columns used by the representation-options loader were verified in the live schema. RLS is enabled on these tables; authenticated SELECT policies allow users to read their own club/buddy-group memberships and approved clubs, zones, and districts.  No live schema or data changes were made. **Do not attempt end-to-end activity testing until the required migrations are reviewed and deployed with the user's explicit approval.**

**Additional live-schema compatibility finding:** `public.matches.max_players` is `NOT NULL` and the existing `matches_min_players_valid` check requires `min_players <= max_players`. Migration `202612110005_launch_ready_game_activities.sql` passes `v_config.max_players` directly into this column. Therefore, although the application-side contract correctly supports a null/unbounded game maximum, the current database match schema cannot launch such a game. A future migration must define a safe operational-capacity strategy (separate from a game's rules maximum) before any unbounded or room-capacity-only game is enabled. This does not block today's two-player Word Chain configuration, but it is a hard blocker for future unbounded games.

**Representation-selection correction implemented on the Phase 2 branch:** `app/games/rooms.tsx` no longer confirms casual play during activity creation or invitation acceptance. Each accepted participant is shown their own eligible choices: casual/unrepresented, active Buddy Groups, their approved club, the approved zone containing that club, and the approved district containing that zone. The participant confirms their own choice; the existing server RPC validates membership and launch locks the destination. This is implemented in GitHub; the user subsequently confirmed local typecheck and all 32 automated tests pass. Live end-to-end verification remains pending.


**Phase 2 SQL review (2026-12-14; repository review only, no database changes):** Reviewed the six generic activity migrations dated 2026-12-11. The RPCs use an empty pinned `search_path`; player-facing functions revoke execution from `public` and `anon` and grant it to `authenticated`; the internal Word Chain finalizer is revoked from all client roles. The generic activity tables have RLS enabled and direct client table privileges revoked, with access mediated by RPCs. This follows current Supabase guidance for SECURITY DEFINER functions and function privileges. The current Supabase changelog's relevant Data API exposure change (effective 2026-10-30) reinforces that table grants are separate from RLS; the migrations intentionally revoke direct table access and use RPCs.

**Lifecycle corrections applied to migration source (2026-12-14; locally validated):** The invitation response and representation-confirmation RPCs now reject a closed or expired parent room. The readiness RPC replacement in migration `202612110004` applies the same guard. If an invitee declines, remaining pending invitations are changed to `withdrawn` in the same transaction. These changes are committed to this branch only; no live database changes or deployment were made. The generic launch migration still inserts `v_config.max_players` into the NOT NULL `matches.max_players` column and constructs a Word Chain-shaped initial `game_state`; both must be made game-neutral before additional game engines are launchable.

Other Phase 2 tasks:
- Complete representation selection UX for casual, Buddy Group, club, zone, and district.
- Discover eligible entities for the signed-in participant using verified database structures/RPCs; do not invent schema.
- Ensure readiness is possible only after invitation acceptance and representation confirmation.
- Validate watcher/player roles and operational room capacity.
- Unify generic and legacy invitations only after equivalent behaviour is tested.
- Verify expiry, closure, queues, cancellation, and room membership transitions.
- Do not enable teams or additional games without complete rules and backend lifecycle.

## Later phases
- **Phase 3:** Generic match runtime; implement configurable room-member and active-player capacity; remove Word Chain assumptions from generic launch; route state/actions/results through a trusted server-side engine boundary; authoritative action validation/persistence; realtime and reconnect.
- **Phase 4:** Game-neutral result contract and idempotent scoring from locked representation.
- **Phase 5:** Game-neutral personal history and leaderboard attribution; verify club-transfer behaviour.
- **Phase 6:** Integrate Word Chain and Ludo adapters; contract and game-specific tests; end-to-end multiplayer/security/regression tests; reusable onboarding checklist for every new game.


**Additional live-schema findings for Phase 3 (read-only inspection, 2026-12-14):** Live `game_room_sessions` has no configured player-capacity column. The current room UI bounds an activity using the count of active room players, but this is not a hard configurable room cap. The live `matches` table has `max_players integer NOT NULL DEFAULT 2`, `min_players integer NOT NULL`, and a check constraint `min_players <= max_players`. Both `turn_duration_seconds` and `match_duration_seconds` are also NOT NULL with legacy defaults. Therefore: (a) generic launch must never insert a null game-rule maximum; a safe finite per-match roster cap must be persisted (locked participant count or a separately enforced operational capacity); (b) untimed games must not interpret legacy timer defaults as actual game rules; generic timer settings belong in versioned game settings/platform metadata; and (c) any hard room capacity feature requires an explicit room-session schema field and server-side enforcement in room join/invite/accept and activity creation/launch. The current application helper and eight-player test do not establish such a database capacity.

**Phase 3 design boundary:** A client-side TypeScript engine registry is not an authority boundary. Initial state, action validation, state transitions and result calculation must execute in a trusted server-side environment. Initial state must not be accepted from the client. Preserve the existing Word Chain root-state/RPC contract during migration; do not replace it with a generic envelope until the Word Chain adapter and legacy compatibility path are tested. The generic launch SQL's current Word Chain-shaped initial state is a blocker for adding other engines.

## Supabase safety
Before any Supabase schema or RPC change:
- Read the installed Supabase skill and check current official Supabase docs/changelog.
- Verify the live project's applied migration state; repository migrations alone do not prove deployment.
- Inspect existing schema, RLS, policies, grants/revokes, and SECURITY DEFINER search paths.
- Prefer additive migrations and preserve legacy flows until tested.
- Never deploy or modify production without explicit user approval.

## Working style requested by the user
- Make substantial, coherent progress in each work session; avoid unnecessary tiny steps.
- Use repository/GitHub access for inspection and edits when available instead of asking the user to paste large files.
- Give concise, exact terminal commands only when local verification is needed.
- Distinguish implemented, locally tested, backend-verified, and deployed work.
- Keep this file updated at the end of each substantial phase so another chat or coding agent can resume without asking the user to repeat project history.
- Do not merge PRs or deploy without the user's explicit approval.


**Player-capacity architecture decision (2026-12-14):** Added `docs/architecture/PLAYER_CAPACITY_AND_PARTICIPATION.md` and linked it from the universal architecture. The 28-game catalogue is not to be constrained by a universal two- or four-player assumption. The model separates (1) total room-member capacity, (2) active-player capacity, (3) game-specific min/max rules (where `null` means no fixed game maximum), and (4) the exact roster locked into each activity/match. Watchers count toward total room occupancy but not player seats. The host should choose from platform-approved capacity options under a centrally configured default and safety ceiling; numeric settings remain undecided deployment configuration rather than invented constants. Existing live `game_room_sessions` has no capacity columns, so Phase 3 needs an additive migration and transactional server enforcement across joins, role changes, invitations, acceptance and launch. The live database was inspected read-only; no schema/data changes were made.

**Phase 3 implementation started (2026-12-14; local verification pending):** Added `src/games/room-capacity.ts` to formalise separate room-member and active-player capacity, with watchers excluded from player seats. Added eight tests covering occupancy, invalid limits, watcher promotion, and safe/unsafe capacity reductions. Added `npm run test:capacity` to the full test suite. These are client-side contract/tests only; no room UI, SQL migration, RPC or live Supabase schema has been changed. The user must pull this branch and run typecheck/full tests before the next server-side migration slice.


**Phase 3 capacity contract locally verified (2026-12-14):** User pulled the capacity-contract slice. `npm run typecheck` passed. Full `npm test` passed all 40 tests: Ludo 16, activity contract 12, engine architecture 4, room capacity 8. Node emitted non-fatal `MODULE_TYPELESS_PACKAGE_JSON` warnings; no test failures.

**Live room-function review (read-only, 2026-12-14):** The live `game_room_sessions` schema has no capacity columns. Existing `game_room_members` uses `member_role` and `status`; invitations are stored as `status='invited'` and do not yet occupy active seats. Existing SECURITY DEFINER room functions pin an empty `search_path`. `join_game_room_session`, `invite_game_room_member`, and `accept_game_room_invitation` lock the parent room row; acceptance currently promotes an invitation to active without capacity validation. `create_game_room_session` inserts the creator as an active player. `leave_game_room_session` currently updates membership without first locking the parent room row. No direct table policies were returned for these two room tables, so the server RPCs are the critical write boundary. No live database changes were made.

**Capacity policy decision (2026-12-14):** The user confirmed that capacity limits must be controlled by the platform administrator and that configuring them is mandatory. The platform-admin policy must specify default total room-member capacity, default active-player capacity, host-selectable capacity options, and an absolute maximum safety ceiling. Room creation and capacity-increasing operations must fail closed if the policy is absent, disabled or invalid. No numeric limits are invented in code or documentation; the platform administrator supplies them during required setup. Policy changes must be audited and must not invalidate existing room occupancy. The implementation must first inspect the existing platform-admin authorization model before defining the policy table and management RPCs. The room migration must serialize every occupancy-changing path on the room row and validate invitations at acceptance, not merely at invitation creation.

**Platform-admin authorization inspection (2026-12-14; read-only):** The existing platform-admin screen authorizes the interface by reading `profiles.platform_role = 'platform_admin'`. Repository search also found the private helper `private.is_platform_admin(p_user_id uuid)`, which checks that same profile field. The capacity-policy management RPCs should reuse the established database-side authorization boundary; do not rely on client UI visibility or user-editable metadata. The live SQL catalog did not return a public platform-admin RPC, and no capacity policy or live schema changes were made.

**Room-capacity policy foundation added to branch (2026-12-14; local verification pending):** Added migration source `202612140001_platform_room_capacity_policy.sql` with a singleton platform policy and append-only audit table. The seeded defaults are 100 total room members and 100 active players; policy remains inactive until a platform administrator supplies approved host-selectable capacity pairs and both absolute safety ceilings. Added administrator-only read/save RPCs using the existing `private.is_platform_admin(auth.uid())` boundary, and added the policy controls to the existing Platform Administration screen. The approved host options are represented as paired values (total members : active players), preventing hosts from selecting incompatible limits. The save RPC validates positive whole numbers, unique options, default inclusion, ceilings, and current open-room occupancy. RPC types were added to the generated database type file. This is repository work only: the migration has not been applied to Supabase, and no live data or schema was changed. Next: local typecheck/tests and a full review of the policy migration, then implement room-level capacity fields and transactional enforcement across legacy and universal room paths.


**Room-capacity enforcement slice added to branch (2026-12-14; local verification pending):** Added migration source `202612150001_enforce_platform_room_capacity.sql`. It adds per-room total-member and active-player limits, grandfathering existing rooms at no less than their current occupancy. A database trigger enforces every membership activation and watcher-to-player promotion at the table-write boundary, locks the parent room row to serialize seat-increasing operations, and fails closed if the mandatory platform policy is inactive or invalid. This automatically covers legacy room joins, invitation acceptance, and Word Chain role rotation without duplicating capacity checks across each RPC. New room creation reads the active policy, permits only an administrator-approved capacity pair, and stores the selected pair on the room. The existing two-argument create RPC remains compatible and uses the configured default; a new capacity-aware RPC supports host selection. A member-facing RPC returns the approved options, the room screen now displays/selects those options, and room details return the locked capacity values. The policy-save RPC now locks the singleton policy row before occupancy validation, serializing policy changes with room creation. This is GitHub branch work only: no Supabase migration was applied and no live data/schema was changed.

**Capacity enforcement review notes:** Pending invitations do not consume room seats; the trigger checks when they are accepted. Leaving, revoking, and player-to-watcher demotion remain possible even if the platform policy is disabled, so members can safely exit and rooms can be closed. Watchers count toward total member capacity but not active-player capacity. Word Chain remains exactly two players; a room configured with fewer than two active-player seats cannot launch a Word Chain match. The next work is local typecheck/tests, then a focused SQL migration review and database integration test plan before any deployment approval.


**Room-capacity migration reconstruction (2026-12-15):** The first draft of `202612150001_enforce_platform_room_capacity.sql` was found to contain duplicated and truncated SQL and must not be applied. It has now been replaced with a single clean migration definition. The corrected source adds grandfathered per-room limits, validates the singleton policy through one locked helper, enforces every seat-increasing membership write with a parent-room row lock, preserves safe exits when policy is inactive, and retains the existing creator-as-watcher behavior. Room creation supports both the legacy default-capacity RPC and the host-selected approved-pair RPC. This correction is committed to the feature branch only; it has not been applied to Supabase. Local typecheck, tests, SQL lint, and integration verification remain outstanding.

**Room-capacity SQL review hardening (2026-12-15):** Added a database-side guard to the room-capacity enforcement migration so platform administrators cannot lower the global safety ceilings below the capacity already assigned to any existing room. This closes a grandfathering edge case: existing rooms retain their stored capacity, so a later policy change must not leave them able to admit members beyond a newly declared platform ceiling. Added seven source-level migration checks covering policy RLS/admin authorization, approved capacity pairs, serialized room-row admission, safe exits, approved room creation, existing-room ceiling protection, and privileged helper search paths. The checks are included in npm test. The migration remains branch-only and has not been applied to Supabase; these are static source checks, not live PostgreSQL concurrency tests.

**Authoritative game-action client boundary added (2026-12-15; local verification pending):** Added `src/games/server-game-client.ts`, a typed client helper that submits only `matchId`, a stable `requestId`, `expectedRevision`, and an untrusted game `intent` to the authenticated `server-game-action` Edge Function. It does not accept client state, scores, or actor identity; it propagates server errors and validates the committed response shape. Added four source-contract tests and included them in `npm test`. This is a reusable client boundary only: no game screen has been routed through it yet, no Edge Function has been deployed, and no database migration has been applied. Next: locally verify the new helper, then integrate one non-legacy game screen behind launchability gates; Word Chain remains untouched.

**Authenticated server game-state read boundary added (2026-12-15; local verification pending):** Added the server-game-state Edge Function. It authenticates the signed-in user, verifies locked match participation and representation, resolves only the exact pinned game/engine/rules adapter, and returns only the engine's participant-specific view. For a newly launched revision-zero match it creates the initial state inside the trusted server runtime; it never accepts client-supplied game state. Word Chain and legacy matches without a generic activity are explicitly rejected so their existing runtime remains unchanged. Added loadServerGameState() to the typed client helper and six static endpoint contract tests; the client helper test now also checks the state-loading contract. These changes are branch-only and not deployed. The user must pull and run typecheck/full tests. The actual Ludo screen and room-to-game UI integration remain outstanding, so Ludo stays unavailable in the catalogue.

**Server-authoritative Ludo screen scaffold added (2026-12-15; local verification pending):** Added `app/games/server-match.tsx`, a participant-facing Ludo screen that loads only the authenticated player's projected state through `loadServerGameState()`, submits roll/move/pass intents through `submitServerGameAction()`, uses the server revision for optimistic concurrency, refreshes after rejected/stale actions, and presents player turns, token positions, placements and completion. Added the reserved route to the Ludo catalogue entry so the generic room route can target this screen once Ludo's configuration is fully launchable. **Ludo remains marked coming soon and its game configuration remains incomplete**, so it is not offered in the game library or generic room launch list. Word Chain files and its legacy RPC flow were not changed. This is UI source only: no local typecheck, automated test, live Edge Function call, migration deployment or end-to-end match test has yet been performed. The screen currently provides a functional action/status interface rather than a rendered Ludo board; board presentation and live multiplayer validation remain follow-up work.


**Server-authoritative Ludo board presentation added (2026-12-15):** Updated `app/games/server-match.tsx` with a 15×15 Ludo board view. It maps each participant's four tokens from their server-projected state onto the shared track, player-specific home lanes, bases and finish area; safe squares and player colours are shown, and token numbers correspond to the move controls. The board is display-only: all roll, move and pass intents still go to the authenticated server runtime, and the client does not calculate or commit game state. Ludo remains `coming_soon` and excluded from launchable room options. This UI change is committed to the feature branch; local typecheck and device/browser layout testing are pending.


**Server match participant names (2026-12-15):** The authenticated server-game-state and server-game-action Edge Functions now resolve each locked participant's profile display name for the trusted engine context. Missing profile labels fall back to a neutral "Kimeza member" label rather than exposing UUIDs in the Ludo board and player list. The read endpoint still returns only the engine-projected participant view. Added source-contract tests for both endpoints. Branch-only change; local typecheck and full tests are pending.


**Game-neutral room play-mode selection (2026-12-15):** The universal room invitation flow now selects the shared play mode from the selected game's declared supported modes and the actual participant count. Two-player games use head-to-head when configured; larger rosters use multiplayer when configured, including games with no fixed maximum that are bounded by room capacity. Team-based mode is never silently selected because explicit team assignment is not yet implemented in the room UI. Added unit tests for two-player, multiplayer, eight-player, unsupported-count and team-mode cases. Word Chain remains head-to-head. Branch-only implementation; local verification pending.


**Generic match launch neutralisation (2026-12-15):** Corrected the generic activity launch migration so it no longer seeds Word Chain-specific fields (words, turn_number, current_turn_user_id, or started) into other games' state. Newly launched generic matches now persist an empty JSON object; the exact pinned server engine creates the initial state on the trusted server boundary at revision zero. The legacy matches.max_players column remains safely populated from the configured finite game maximum or, for games with no fixed maximum, the exact locked participant count. The generic insert no longer supplies legacy timer columns, allowing their existing database defaults to satisfy old schema constraints; timer rules remain in versioned activity settings and are interpreted by the server engine, not inferred from those legacy fields. Added migration contract tests and included them in the full test suite. Branch-only source change; no Supabase migration has been applied.

**Server match routing and request identity hardening (2026-12-15):** Corrected the server-match screen to generate RFC 4122 version 4 UUID request IDs, matching the strict UUID contract enforced by the server action endpoint; added a 100-ID uniqueness/format regression test. Generic match-state/action responses now include the authoritative game code, the client validates it, and the server match screen refuses to interpret an unknown game's projected state as Ludo. Generic activity launches route to the shared server-authoritative match screen, while Word Chain continues to use its existing legacy screen. Added regression coverage for generic-versus-legacy routing and game-code metadata. All changes are feature-branch source only; local typecheck/tests and device/end-to-end verification are still pending.


## 2026-12-15 — Universal runtime and Ludo completion push

**Latest verified checkpoint before this slice:** the user pulled commit `cee8021`; `npm run typecheck` passed and `npm test` passed all 114 tests. The changes below are newer branch commits and still require one consolidated local verification run.

**Universal server runtime foundation now present:**
- Version-pinned server engine registry and adapter contract.
- Server-owned initial state, action validation, deterministic server randomness, state transitions, result calculation and atomic persistence.
- Participant-only state projections, request UUIDs, optimistic revision checks and idempotent retry handling.
- Generic launch uses neutral initial state and preserves the legacy Word Chain runtime.
- Room capacity, game player limits, and locked match roster are separate concepts.

**Ludo participant experience separated from shared transport:**
- Added a participant-screen registry keyed by stable game code.
- Extracted the Ludo board, player display, turn controls and token-position view into `app/games/participant-screens/ludo.tsx`.
- `app/games/server-match.tsx` now owns shared authentication, state loading, polling, action submission and error handling, and resolves the game-specific screen through the registry.
- Unknown game codes remain unavailable rather than falling through to Ludo.
- Ludo remains 2–4 players, untimed, head-to-head/multiplayer only. Team play is not advertised.
- Ludo board geometry test verifies 52 unique track squares.

**Important runtime corrections:**
- Generic launch now assigns a persistent one-based `player_order` to every match participant, based on invitation order. Both server-game-state and server-game-action load participants in this order. This stabilizes first player, Ludo colours and turn ownership across requests.
- Fixed a terminal Ludo state validation bug: completed Winner Ends matches retain the winner as the last actor, and completed Continue for Placements matches retain the final actor. The server adapter now accepts these valid terminal states for restore/history reads.
- Added tests for terminal-state restoration, participant ordering, Ludo readiness configuration, screen registration and board geometry.

**Current branch configuration:** Ludo is marked ready in the client game configuration and catalogue, and the Ludo participant screen is registered. This is not yet sufficient for live launch: the database seed configuration still marks Ludo incomplete, does not enable challenges, and includes unsupported team play. An additive readiness migration is still required to set the database configuration to ready, enable shared-match challenges, remove `team_based`, and record the supported finish-mode settings.

**Live Supabase state (read-only recheck, 2026-12-15):** project `Kimeza-play` is active and healthy. Applied migration history still ends at `20261128095535`; none of the generic activity/server-runtime migrations in this branch have been deployed. No live schema, data, Edge Function or deployment changes were made. Do not expose Ludo to real members or attempt end-to-end launch until the generic migrations and Ludo readiness migration are reviewed and explicitly approved for deployment.

**Remaining Ludo completion gates:**
1. Add the database readiness migration. Ludo keeps its room members as active players after completion so they can start another match; no automatic watcher demotion is configured for Ludo.
2. Run the full local typecheck and test suite.
3. Review/apply the branch migrations only after explicit approval; deploy both server Edge Functions only after the database migration state is correct.
4. Perform a real 2-player and 3/4-player room-to-match test, including dice rolls, captures, three consecutive sixes, exact home entry, terminal result, scoring and personal history.
5. Check the participant screen on an actual target device/browser size before enabling Ludo broadly.

**No merge, production migration, Edge Function deployment or production data mutation is authorized by this checkpoint.**

**Ludo database readiness migration added (2026-12-15):**
- Added `202612150003_enable_ludo_server_runtime.sql`. It enables Ludo only when the exact pinned `ludo@1.0.0` server engine exists, and configures shared matches, 2–4 players, head-to-head/multiplayer only, challenges, and the two implemented finish modes.
- Migration fails closed if the prior engine-version pin is missing. It does not touch Word Chain configuration.
- Added a dedicated migration regression test and included it in `npm test`.
- Migration remains branch-only and has not been applied to Supabase. The live database remains unchanged.
