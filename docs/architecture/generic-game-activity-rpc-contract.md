# Generic game activity RPC contract

## Status

Partially implemented additively in repository migration
`202612110002_generic_game_activity_invitation_rpcs.sql`. These changes are
not deployed to the live database. The first backend slice adds an internal
game configuration registry plus authenticated RPCs for activity creation,
invitation response, readiness, representation confirmation, caller-filtered
activity reads and creator cancellation. The existing pairwise Word Chain
challenge RPCs and fellowship flows remain untouched. Launch, team assignment,
independent-solo progress and score settlement remain subsequent phases.

The live project was inspected read-only. It runs PostgreSQL 17 and currently
has these room structures:

- `game_room_sessions`: room owner, title, room code, status and expiry.
- `game_room_members`: user membership, player/watcher role and membership
  lifecycle.
- `game_challenges`: pairwise challenger/challenged queue entries.
- `matches` and `match_participants`: existing shared-match records.
- Existing room RPCs are SECURITY DEFINER functions in `public`.

The current `create_game_challenge` accepts a game code but only permits
`word_chain`; `launch_next_game_challenge` is also Word Chain-specific.
Neither should be repurposed as a generic endpoint.

## API boundary and security decision

The new activity tables intentionally have RLS enabled and direct
`anon`/`authenticated` table privileges revoked. Client code must not write
these tables directly.

Before choosing an RPC schema, verify the project's PostgREST exposed-schema
configuration. Preferred options, in order:

1. Put narrowly scoped RPCs in a dedicated non-public schema and expose that
   schema only if the authenticated app must call it through PostgREST.
2. If a non-exposed schema cannot be called by the app, use a narrowly scoped
   public RPC facade with explicit `REVOKE EXECUTE FROM PUBLIC, anon` and
   `GRANT EXECUTE TO authenticated` for every function.

Any SECURITY DEFINER function must:
- reject a null `auth.uid()` before reading or changing activity data;
- use a fixed empty search path and fully qualified object names;
- accept no caller-supplied acting-user identity;
- validate caller authority and every target user against current room
  membership inside the same transaction;
- have explicit execute grants (never rely on PostgreSQL's default PUBLIC
  execute grant);
- return only data the authenticated caller is permitted to see.

Do not copy the existing broad SECURITY DEFINER pattern without reviewing each
function's authorization. Run Supabase security advisors and negative
authorization tests before release.

## RPC surface and implementation status

All write operations are transactional and derive the acting user from `auth.uid()`. The following first-slice RPCs are implemented in the new migration:

| RPC | Purpose |
| --- | --- |
| `create_game_activity` | **Implemented.** Create parent activity and participant invitations from active room players, using the server-side game configuration registry. |
| `respond_game_activity_invitation` | **Implemented.** Accept or decline the caller's own invitation. |
| `withdraw_game_activity_participation` | Planned. Withdraw the caller before launch, subject to activity state. |
| `set_game_activity_ready` | **Implemented.** Set readiness for the caller only. |
| `set_game_activity_teams` | Planned. Host/captain assigns a complete, validated team plan before launch. |
| `confirm_game_activity_representation` | **Implemented.** Each participant confirms their own scope; server verifies current Buddy Group/club/zone/district membership. |
| `launch_game_activity` | Planned. Lock the room, validate all launch conditions and atomically launch/queue. |
| `get_game_activity` | **Implemented.** Return an activity view only to an invited/participating caller. |
| `start_independent_solo_session` | Create or resume the caller's private child session. |
| `save_independent_solo_progress` | Persist only the caller's child-session state. |
| `complete_independent_solo_session` | Finalize the caller's result once; parent aggregation is idempotent. |
| `cancel_game_activity` | **Implemented.** Creator cancels an unlaunched activity; participant rows are withdrawn. |

The universal-room migration history has been restored and clean-replay verified. The new RPC migration is undergoing its own clean-replay CI validation.

## Creation and invitation rules

- The caller must be an active `player` member of the requested room.
- The server resolves the game configuration from an authoritative registry;
  client-supplied player limits, timer rules, readiness policy, scoring model
  and team settings are not authoritative.
- Every selected participant must already be an active room member with role
  `player`. A watcher cannot be promoted into an activity implicitly.
- Participant IDs are selection targets only; they never prove membership or
  consent.
- A parent activity records a stable configuration and rules version at
  creation so later catalogue changes cannot rewrite an existing activity.
- Enforce game minimum/maximum separately from the room's operational
  membership capacity. A null game maximum means no fixed game-level cap.
- Shared-match games create one shared game lifecycle. Independent-solo games
  create one private child session per accepted participant.

## Queue and launch transaction

1. Lock the `game_room_sessions` row with `FOR UPDATE` to serialize launch
   decisions for that room.
2. Recheck that the room is open, not expired, and the caller is still an
   active player/authorized host.
3. Lock the selected activity and relevant participant rows.
4. Recheck game readiness, participant count, participant acceptance/readiness,
   team completeness and representation confirmation.
5. For a shared match, create exactly one match and its participants in the
   same transaction. Do not launch if another incompatible match is active.
6. Mark selected room members as players and all other active room members as
   watchers only according to the room's established role rules. Do not add
   watchers as match participants.
7. For an independent-solo parent, create child sessions without creating one
   shared game state. Each participant's state is private.
8. Persist launched/queued state and return a caller-filtered response.

Queue ordering must be FIFO using a stable created timestamp plus ID as a
tie-breaker. Expired, declined, cancelled or incomplete entries must not block
the queue. Never silently skip a still-valid accepted activity. Reconcile the
exact current active-match semantics against recovered room migration SQL
before implementation.

## Representation and scoring boundary

- Every participant chooses and confirms their own scope: none, Buddy Group,
  club, zone or district.
- The server validates membership in the represented entity at confirmation
  time. Client-provided entity IDs are untrusted.
- At launch, lock the participant's representation and destination. It cannot
  be changed after play starts.
- Scope `none` has no represented entity and can create personal history only.
  It must never create organisational leaderboard credit.
- Club/zone/district/Buddy Group score eligibility is evaluated from the
  locked representation and verified membership, not from general account
  membership.
- Score writes must use an idempotency key tied to activity + participant +
  scoring event. Replays must not duplicate points.
- Historical personal results remain attached to the user. A club transfer
  must not move old-club ledger entries into the new club's ranking.

## Independent solo result aggregation

- Each participant may read and update only their own child session.
- The parent may expose completion status and aggregate standings, but must not
  expose another participant's private in-progress game state.
- A parent becomes `awaiting_results` until all required sessions complete or
  the configured deadline policy expires them.
- Once the comparison set is closed, compute results deterministically from
  stored result payloads and the pinned rules version.
- Completion and score posting must be idempotent.

## Required tests before enabling any game

### Authorization
- Anonymous caller rejected.
- Authenticated non-member rejected.
- Watcher cannot create or join as a player without an explicit authorized
  membership transition.
- Caller cannot accept, decline, ready, withdraw or save progress for another
  user.
- Caller cannot read another participant's solo state.
- Host-only operations reject ordinary participants.

### Integrity and concurrency
- Duplicate participant IDs rejected.
- Participant outside the room rejected even if a forged ID is supplied.
- Concurrent create/launch requests serialize on the room.
- Two activities cannot launch into the same single-match room simultaneously.
- Queue order is stable and expired entries do not block.
- Team assignment is complete, unique and activity-scoped.
- Representation entity and membership are revalidated at confirmation and
  locked at launch.
- Duplicate completion calls do not duplicate personal or organisational
  points.

### Compatibility
- Existing Word Chain create/respond/launch RPC signatures and behaviour remain
  unchanged.
- Existing fellowship room and fellowship challenge flows remain separate.
- Existing room watcher invitation, reaction and gallery behaviour remains
  unchanged.
- Test against a clean database replay and a disposable copy of the live
  schema before deployment.

## Remaining prerequisites and next implementation steps

1. Finish clean migration replay for `202612110002` and fix any SQL errors found by CI.
2. Add SQL-level negative authorization tests for anonymous callers, non-members, watchers, forged participant IDs and cross-user actions.
3. Implement team assignment and the launch transaction only after reconciling exact active-match semantics and room watcher/player transitions.
4. Implement independent-solo private progress and idempotent result/score settlement.
5. Integrate the new activity API into the universal rooms UI without replacing the legacy Word Chain path until parity tests pass.
6. Obtain explicit approval before applying any migration to the live project.
