# Kimeza Play — Player Capacity and Participation Model

**Status:** Phase 3 implementation in progress; migration source committed, deployment and end-to-end verification pending  
**Applies to:** All catalogue games and future additions  
**Product scope:** Rotary and Rotaract members only

## 1. Purpose

Kimeza Play's catalogue includes small competitive games, solo puzzles, and social activities that may involve a large club group. The platform must not impose a universal two-player or four-player assumption. Player limits are game rules; room capacity is an operational setting; spectators are not players.

This document defines those concepts separately so new games can be added without redesigning rooms or multiplayer services.

## 2. Four separate counts

The platform must keep these values distinct:

1. **Room member capacity** — the maximum number of people who may occupy a room. It includes active players and watchers.
2. **Active player capacity** — the maximum number of room members who may currently hold a player seat. A watcher does not consume a player seat.
3. **Game player range** — the game's own minimum and maximum permitted players. The maximum may be `null` when the game has no fixed game-rule maximum.
4. **Activity/match roster** — the exact set of people selected and locked into one activity or match.

A room can host more people than a particular match needs. A large room does not make a two-player game support more players. Conversely, an unbounded group activity can use as many eligible active players as the room's enforced active-player capacity permits.

## 3. Effective player limits

For a shared match:

- The selected roster must meet the game's configured minimum.
- If the game has a finite maximum, the roster cannot exceed it.
- If the game maximum is `null`, the roster is bounded by the room's enforced active-player capacity.
- The server calculates and validates the effective limit. Client-side checks are only user-interface preflight.
- At launch, the exact accepted roster is locked. Later room joins or role changes cannot silently alter that match's participants.

The database's existing `matches.max_players` is NOT NULL. Generic launch must store a finite per-match value, such as the locked roster size or a separately enforced operational ceiling. It must never pass a nullable game-rule maximum into that column.

For independent-solo activities, the activity cohort and each participant's private session are separate concepts. The cohort is bounded by room capacity; each private session has one player. The shared-match player minimum/maximum must not be incorrectly applied to the private child session.

## 4. Room capacity policy

The recommended product model is:

- A room has an explicit configurable member capacity and active-player capacity.
- The room creator/host may select from platform-approved capacity options when creating a room, subject to a centrally configured safety ceiling.
- The initial platform defaults are 100 total room members and 100 active players. Total members include both players and watchers.
- The platform administrator must configure approved host-selectable capacity pairs and separate absolute total-member and active-player safety ceilings before room creation is enabled.
- Hosts may select only one of the approved capacity pairs; they cannot exceed either safety ceiling.
- The platform safety ceilings and defaults are central configuration, not magic numbers repeated in game code.
- Active membership and watcher-to-player promotion are enforced at the database membership-write boundary, transactionally. All paths that increase occupancy must pass this boundary.
- Pending invitations do not reserve seats; capacity is checked when an invitation is accepted. No existing member is silently removed.
- Spectator capacity may be separately limited by platform policy, but watchers never count toward a game's active player requirement.
- A room capacity change cannot reduce capacity below current occupancy. A reduction that would invalidate current occupancy must be rejected or deferred until seats are free.

The initial defaults are 100/100. The approved host-selectable pairs and both absolute safety ceilings must still be entered and approved by a platform administrator as a required setup step. Until that configuration is valid and active, room creation and occupancy-increasing operations fail closed. Existing rooms are grandfathered at migration time with capacities no lower than their current occupancy; safe exits and room closure remain available.

## 5. Role and seat lifecycle

- Every room member has an explicit role, such as player or watcher, and a membership status.
- Only active members with the player role count toward active-player capacity and may be selected into a match.
- Changing watcher to player requires an available player seat and server validation.
- Changing player to watcher releases the seat, but must not alter an already locked in-progress match roster.
- A participant's match status (invited, accepted, ready, playing, completed, withdrawn, etc.) is separate from their room role.
- Spectators can observe only what the game's spectator/privacy configuration permits. Hidden information must not leak through generic room or realtime payloads.

## 6. Game-specific player configuration

Each game's versioned configuration must define:
- minimum players;
- maximum players, or `null` for no fixed game-rule maximum;
- supported play modes (solo, head-to-head, multiplayer, team-based);
- whether the game is a shared match or independent-solo activity;
- team constraints and assignment method, if team play is enabled;
- spectator permissions and any game-specific restrictions.

No player range should be guessed from the game title. It must be established from the approved rules/mechanics guide and tested rules. A game with incomplete or unknown limits remains unavailable for launch until its configuration is completed.

## 7. Current 28-game catalogue: capacity planning register

The catalogue currently contains 28 games in four categories:

### Strategy & Board
- Chess
- Draughts / Dama
- Omweso
- Ludo
- Ayo / Bao
- Reversi / Othello

### Logic & Number
- Sudoku
- Kakuro
- Magic Squares
- Minesweeper
- Nonograms / Picross
- 2048
- KenKen

### Word & Language
- Scrabble / Word Blitz
- Boggle
- Hangman
- Word Chain
- Cryptograms
- Anidram / Word Scramble

### Party, Social & Icebreakers
- Trivia Showdown
- Secret Agent / Imposter
- Spyfall
- Doodle Dash
- Most Likely To
- Two Truths and a Lie
- Quick-Draw Buzzer
- Virtual Icebreaker Bingo
- Caption This!

This register is a planning inventory, not a claim that every game is already implemented or that exact player counts have been approved. During game onboarding, each game's rules guide must be translated into a versioned configuration and verified with tests.

Known configured examples:
- Word Chain: exactly 2 players; preserve its existing behaviour.
- Ludo: 2–4 players; implementation remains incomplete and must not be enabled yet.

The remaining games must receive explicit player-range and play-mode decisions before they become launchable. In particular, social/group activities should be allowed to declare a flexible or unbounded game maximum when their rules support it, relying on enforced room capacity rather than an arbitrary four-player cap.

## 8. Server enforcement and data model implications

The live `game_room_sessions` table currently has no configured capacity columns. The current UI's count of active room players is not a hard capacity guarantee.

The Phase 3 capacity slice now in the branch:
1. Adds explicit `max_members` and `max_active_players` fields to room sessions and backfills existing rooms without reducing current occupancy.
2. Uses a database trigger on room-member activation and role promotion as the authoritative transactional guard. It locks the parent room row before counting seats, covering legacy join/accept and Word Chain role-rotation paths.
3. Requires an active platform policy for new rooms and occupancy-increasing membership changes; hosts select only approved capacity pairs.
4. Exposes the approved options to the room-creation UI and returns the locked capacities when a room is opened.

Still required before this feature is complete:
- Review and locally validate the new migration and UI changes.
- Add/verify database integration tests for concurrent joins, invitation acceptance, and watcher promotion.
- Validate generic activity participant counts and launch against room capacity in the same transaction.
- Lock the exact participant roster and configuration/rules versions for the match.
- Persist a finite match roster ceiling compatible with the existing NOT NULL `matches.max_players` column.
- Keep legacy Word Chain RPCs and state shape working until the generic runtime has passed regression and end-to-end tests.

The migration is repository source only and has not been applied to the live project.

The migration must inspect and preserve current RLS, grants/revokes, function ownership, pinned `search_path`, and existing room data. Do not deploy it to the live project without explicit approval.

## 9. Required tests

The shared platform contract must test at least:

- finite game maximum lower than room capacity;
- room capacity lower than a finite game maximum;
- unbounded game maximum bounded by active-player capacity;
- active players plus watchers at total room capacity;
- watchers excluded from player count;
- promotion from watcher to player when a seat is available and rejection when full;
- demotion from player to watcher;
- room capacity reduction below current occupancy rejected;
- concurrent joins/promotions cannot exceed capacity;
- invitation acceptance after room capacity has been reached is rejected or safely withdrawn;
- locked match roster does not change when room membership changes;
- independent-solo cohort capacity versus one-player child sessions;
- legacy Word Chain remains exactly two players and regression tests continue to pass.

## 10. Phase 3 implementation order

1. Define the server-authoritative capacity and roster contracts.
2. Add additive database columns and transactional enforcement in a migration.
3. Update room creation/join/role-change UI and RPCs to use configured capacity.
4. Update activity creation/acceptance/launch to validate and lock exact rosters.
5. Correct generic launch handling for nullable game maxima and legacy NOT NULL timer columns.
6. Establish the trusted server-side engine execution boundary and game-neutral state envelope without breaking Word Chain.
7. Add integration tests for capacity races, lifecycle and legacy compatibility.

A feature is not complete merely because the client hides a button or a TypeScript helper returns a valid count. The server and database must enforce the same limits.


## 11. Organisation-scoped capacity and visitors

The earlier single global policy in Section 4 is superseded for new rooms by the hierarchy-specific policy in [ORGANISATION_SCOPED_ROOMS_AND_VISITS.md](./ORGANISATION_SCOPED_ROOMS_AND_VISITS.md). New rooms must select a Buddy Group, Club, Zone or District host scope and use that scope's approved capacity policy. The explicit club default is 100 total members, adjustable up to 200. Visitor access is controlled by the host and visit attribution is separate from official match representation.

Do not apply the existing global capacity migration unchanged. It must be replaced or revised to preserve legacy unscoped rooms while adding per-scope policies, visitor admission, immutable visit snapshots and personal-only visit score attribution.
