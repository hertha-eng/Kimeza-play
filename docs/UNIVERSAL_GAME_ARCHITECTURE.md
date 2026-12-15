# Kimeza Play — Universal Game Platform Architecture

**Status:** Phase 1 verified locally; Phase 2 source and automated tests locally verified; generic migrations not deployed  
**Scope:** Architecture contract and engine registration foundation  
**Platform:** Rotary and Rotaract members only

## 1. Non-negotiable architecture rule

Build platform-wide capabilities once. A new game contributes its own rules,
state model, actions, presentation and result interpretation; it must reuse
the existing platform services.

A new game must not introduce a second room manager, multiplayer manager,
invitation system, readiness system, representation system, timer service,
match lifecycle, scoring ledger or personal-history service.

## 2. Responsibility boundaries

### Universal platform services

These services are shared by every compatible game:

- Game catalogue, configuration and engine registry
- Room creation, joining, membership, active-player availability, expiry and closure
- Participant selection, roles, teams, invitations and challenges
- Readiness and pre-match representation confirmation/locking
- Match creation, state persistence, action transport and lifecycle
- Realtime synchronisation and reconnection
- Timers and expiry
- Standard result acceptance, scoring, personal history and leaderboards
- Spectator permissions, reactions and room conversation
- Shared test fixtures and integration tests

### Game-specific modules

Each game owns only:

- Rules and legal action logic
- Game state and state transitions
- Game-specific settings and validation
- Game-specific user interface and visual assets
- Private-information rules and player-specific views
- Interpretation of its final result into the standard result contract

## 3. Engine contract

The file src/games/engine-contract.ts defines the common adapter boundary.

Every engine provides:
1. createInitialState — initialise from platform-supplied players and settings.
2. validateAction — validate an action for the acting participant.
3. applyAction — return the next state after an accepted action.
4. getStatus — report waiting, in-progress or completed.
5. getResult — return the standard result after completion.
6. serialize and restore — persist and restore game state.

Optional capabilities:
- getLegalActions for games whose legal actions can be enumerated.
- getViewForPlayer for games with hidden information or spectator-specific views.

Engine functions must be deterministic and side-effect free. They must not
write to Supabase, send network requests, make authorization decisions, or
award organisational points. The platform remains authoritative for identity,
permissions, match membership, representation and scoring.

The standard result distinguishes game results from organisational points.
The scoring service interprets the result and the locked representation
snapshot; engines never choose a leaderboard destination.

## 4. Engine registry

src/games/engine-registry.ts is the single lookup point for implemented
engines. Register an adapter once during application startup, keyed by its
stable gameCode. Duplicate registrations and incomplete adapters are rejected.

The registry is intentionally separate from the catalogue and configuration:

- Catalogue: what games exist and how they are presented.
- Configuration: what a game supports and whether it is launchable.
- Engine registry: which game rules implementation is installed.
- Room/match services: how players gather and play.
- Scoring/history: how completed results are recorded and attributed.

A game is launchable only when its catalogue entry, validated configuration,
registered engine, supported route and backend lifecycle are all ready.

## 5. Player counts and teams

Game player limits belong to each game's configuration. A null maximum means
there is no fixed game-level maximum. Operational room member capacity and
active-player capacity are separate from game rules and from one another.
Watchers consume room-member capacity but never consume active-player seats.
No shared service may assume that every game has two or four players.

The exact activity roster is locked at launch. A finite game maximum is
enforced even when the room is larger; an unbounded game is bounded by the
server-enforced active-player capacity. The room creator/host may choose among
platform-approved capacity options, subject to centrally configured defaults
and a safety ceiling. Numeric defaults and ceilings remain deployment settings,
not hard-coded game assumptions.

See [Player Capacity and Participation Model](architecture/PLAYER_CAPACITY_AND_PARTICIPATION.md)
for the full data model, lifecycle rules, catalogue inventory and test gates.

Team play is unavailable until the selected game's team rules and assignment
method are fully configured and validated.

## 6. Representation and scoring invariants

Before a match starts, every player must explicitly confirm one representation:
casual/unrepresented, Buddy Group, club, zone or district. The server verifies
membership and locks the selected destination for that match.

Casual play must not award organisational leaderboard points. Historical
personal records remain attached to the player's account. Points already
credited to an old organisation remain with that organisation after a member
moves clubs; they do not transfer to the new organisation.

## 7. Existing systems and migration approach

The current project already has game configuration, room contracts, generic
activity records/RPCs, a generic matches table, Word Chain and Ludo rules, and
a personal-history pathway.

These are foundations to extend, not systems to replace wholesale. Legacy
Word Chain challenge and finalisation paths must remain functional until the
generic lifecycle has equivalent tested behaviour. Do not switch production
traffic or remove legacy functions as part of the architecture-only foundation.

## 8. Phase plan and completion gates

### Phase 1 — Universal architecture foundation
- [x] Define the engine adapter contract.
- [x] Add one central engine registry.
- [x] Add registry validation and tests.
- [x] Document universal versus game-specific responsibilities.
- [x] Add registry validation tests and include them in the npm test suite.
- [ ] Run local typecheck and the complete test suite before accepting the phase.

### Phase 2 — Universal rooms and multiplayer

The Phase 2 branch now contains the first participant-selection slice. The room
screen no longer creates an activity from a per-member one-click action: the
creator selects active room players and submits the complete participant list.
The selection bounds come from each game's min/max configuration and are
clamped by the active player capacity of the room. A null game maximum is
therefore not treated as four; it is bounded only by room capacity.

This is not yet the complete multiplayer phase. The current launchable game
(Word Chain) remains configured for exactly two players, so the new UI preserves
that rule today. The eight-player test exercises the generic contract using a
future-style unbounded multiplayer configuration; it does not make Word Chain
or Ludo multiplayer or launchable.

- [x] Add a shared effective participant-limit helper (game maximum is clamped by the operational player count supplied by the caller; null game maximum uses that count).
- [x] Add room UI selection for one or more active room players, bounded by the selected game's configuration.
- [x] Test finite limits, unbounded games, invalid operational counts and an eight-player activity contract.
- [x] Run local typecheck and the full test suite after the Phase 2 lifecycle corrections (32 tests pass).
- [ ] Require a valid platform-admin capacity policy (defaults, allowed options and hard safety ceiling) before room creation; add configurable room-member and active-player capacities with authoritative server-side enforcement. Missing/invalid policy must fail closed. Follow the Player Capacity and Participation Model.
- [ ] Verify the participant-selection flow against a deployed Supabase environment.
- [ ] Unify generic and legacy invitation/challenge entry points.
- [ ] Complete team assignment, watchers and readiness.
- [x] Complete representation selection UI and server-side membership validation/locking in migration source (deployment and live E2E remain pending).
- [x] Add closed/expired-room guards to invitation response, representation confirmation and readiness RPC migration source; close outstanding invitations when one participant declines.
- [ ] Verify expiry, closure, queues and room membership transitions against a deployed test environment.

### Phase 3 — Universal match runtime

First Phase 3 implementation slice (committed and locally verified):
- Added `src/games/room-capacity.ts` with game-neutral contracts for total room-member capacity, active-player capacity, occupancy snapshots, watcher promotion and safe capacity reductions.
- Added eight tests in `src/games/room-capacity.test.mjs` and included them in `npm test`.
- User verified `npm run typecheck` and all 40 tests passed on 2026-12-14.
- This is a pure TypeScript preflight contract only. It does not yet change the room UI, database schema or server enforcement.

- [ ] Define a trusted server-side engine execution boundary; client-side registry execution must never be authoritative for game actions or results.
- [ ] Initialise each match through its registered server-side engine adapter; do not accept client-supplied initial game state.
- [ ] Remove the Word Chain-only root-state assumption from generic launch while preserving the legacy Word Chain RPC contract until its adapter is fully migrated.
- [ ] Clarify `matches.max_players` semantics. It is NOT NULL in the live schema; the generic launch must persist a finite per-match roster limit (the locked participant count or an explicitly enforced room capacity), never a nullable game-rule maximum.
- [ ] Add explicit room-member and active-player capacity fields through an additive migration, with safe defaults and transactional enforcement.
- [ ] Keep game-rule min/max in the versioned game configuration; enforce finite maximums server-side, and for unbounded games bound the selected roster by verified active room players.
- [ ] Separate legacy timer columns from game-neutral settings. They are NOT NULL in the live schema and cannot represent an untimed game as authoritative timer rules.
- [ ] Route state actions through server-side validation and persistence using the engine adapter.
- [ ] Standardise realtime updates, reconnection and timers.

### Phase 4 — Universal results and scoring
- [ ] Finalise matches through a game-neutral result contract.
- [ ] Award points from validated result plus locked representation.
- [ ] Enforce idempotent scoring and prevent duplicate awards.
- [ ] Preserve each game's configured scoring and tie rules.

### Phase 5 — Personal history and leaderboards
- [ ] Make history query game-neutral and configuration/registry-driven.
- [ ] Preserve game-specific details as structured result payloads.
- [ ] Keep personal history independent of current club membership.
- [ ] Verify organisational attribution and transfer behaviour.

### Phase 6 — Game integration and testing
- [ ] Adapt Word Chain and Ludo to the contract and register them at application startup.
- [ ] Complete Word Chain and Ludo against the shared framework.
- [ ] Add standard contract tests every engine must pass.
- [ ] Add game-specific rules tests.
- [ ] Add end-to-end multiplayer, security and regression tests.
- [ ] Use the same onboarding checklist for every future game.

## 9. Phase completion policy

A phase is complete only when its code, tests, migration requirements,
compatibility checks and verification steps are documented. A GitHub source
change alone does not prove that a migration has been applied to live Supabase
or that a local build passes.
