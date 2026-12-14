# Kimeza Play — Persistent Project Status

**Repository:** https://github.com/hertha-eng/Kimeza-play  
**Local folder (current Mac workflow):** `/Users/farmyard/Progress/Kimeza-play`  
**Current branch:** `feature/universal-game-architecture-phase-3`  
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
11. Future games may support more than four players. Player counts must be configuration-driven, separate from operational room capacity.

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

**Representation-selection correction implemented on the Phase 2 branch:** `app/games/rooms.tsx` no longer confirms casual play during activity creation or invitation acceptance. Each accepted participant is shown their own eligible choices: casual/unrepresented, active Buddy Groups, their approved club, the approved zone containing that club, and the approved district containing that zone. The participant confirms their own choice; the existing server RPC validates membership and launch locks the destination. This is implemented in GitHub and passed the user's subsequent local typecheck and full 32-test suite; live end-to-end verification remains pending.


**Phase 2 SQL review (2026-12-14; repository review only, no database changes):** Reviewed the six generic activity migrations dated 2026-12-11. The RPCs use an empty pinned `search_path`; player-facing functions revoke execution from `public` and `anon` and grant it to `authenticated`; the internal Word Chain finalizer is revoked from all client roles. The generic activity tables have RLS enabled and direct client table privileges revoked, with access mediated by RPCs. This follows current Supabase guidance for SECURITY DEFINER functions and function privileges. The current Supabase changelog's relevant Data API exposure change (effective 2026-10-30) reinforces that table grants are separate from RLS; the migrations intentionally revoke direct table access and use RPCs.

**Lifecycle corrections applied to migration source (2026-12-14; locally verified):** The invitation response and representation-confirmation RPCs now reject a closed or expired parent room. The readiness RPC replacement in migration `202612110004` applies the same guard. If an invitee declines, remaining pending invitations are changed to `withdrawn` in the same transaction. These changes are committed to this branch only; no live database changes or deployment were made. The generic launch migration still inserts `v_config.max_players` into the NOT NULL `matches.max_players` column and constructs a Word Chain-shaped initial `game_state`; both must be made game-neutral before additional game engines are launchable.

Other Phase 2 tasks:
- Complete representation selection UX for casual, Buddy Group, club, zone, and district.
- Discover eligible entities for the signed-in participant using verified database structures/RPCs; do not invent schema.
- Ensure readiness is possible only after invitation acceptance and representation confirmation.
- Validate watcher/player roles and operational room capacity.
- Unify generic and legacy invitations only after equivalent behaviour is tested.
- Verify expiry, closure, queues, cancellation, and room membership transitions.
- Do not enable teams or additional games without complete rules and backend lifecycle.

## Phase 3 — Universal match runtime (design baseline)

**Working branch:** `feature/universal-game-architecture-phase-3`  
**Design document:** `docs/PHASE_3_DESIGN.md`

The user confirmed that the architecture must accommodate games with many participants. The capacity model therefore separates:
1. Game-rule minimum/maximum (a game's maximum may be null/unbounded).
2. A configurable, persisted room player capacity selected by the room creator.
3. A configurable platform safety ceiling and, where needed, a lower game-specific operational ceiling.

Only active player members consume room player slots; watchers are separate. The effective activity maximum is the minimum applicable finite bound. The match launch must persist a finite resolved `matches.max_players` because the live column is NOT NULL; the actual selected roster remains separately recorded. No numeric platform ceiling or default room capacity has been invented pending usage and load/performance review.

**Additional room-role blocker found during live read-only inspection:** room creation makes only the creator an active player; joining by code and inviting members both default to watcher; accepting an invitation preserves watcher role. There is no room-member role-change RPC, and the room screen offers no watcher-to-player promotion. RLS is enabled and authenticated users have no direct table privileges, so direct client updates are not an acceptable workaround. A secure host-authorized player/watcher assignment and promotion/demotion flow must be implemented alongside capacity enforcement before genuine multi-player room use can work.

Phase 3 implementation order:
- Implement secure room player/watcher assignment and promotion/demotion, with host authorization and transactional capacity checks.
- Inspect all room create/join/invite/accept/role-change RPCs and server runtime deployment layout.
- Add a pure, tested capacity policy.
- Design additive room capacity schema and transactional slot enforcement.
- Correct generic launch's nullable max and Word Chain-shaped state assumptions without breaking legacy Word Chain.
- Establish trusted server-side engine initialization, action validation, state transitions and result calculation.
- Add large-player tests, concurrency tests, and regression coverage.

**Initial Phase 3 code slice committed (local verification pending):** `src/games/room-capacity.ts` and `src/games/room-capacity.test.mjs` provide requested room-capacity validation, active-player counting that excludes watchers/invited/departed members, effective limits for finite and unbounded games, optional lower game operational ceilings, and player-role promotion preflight. The room-capacity tests are now included in `npm test`. No database migration or runtime RPC/Edge Function has been deployed. Live Supabase migrations and production traffic remain untouched. Explicit user approval is required before deployment.

## Later phases
- **Phase 4:** Game-neutral result contract and idempotent scoring from locked representation.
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
