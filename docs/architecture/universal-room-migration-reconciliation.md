# Universal room migration reconciliation

## Why this document exists

The live Supabase project has migration history that is not represented in
`supabase/migrations/` on this branch. The generic activity migration must
not be deployed until this drift is reconciled and the repository can reproduce
the live schema from a clean database.

This is a read-only audit. No live database changes were made.

## Live migration history absent from the repository

The following live migration versions were returned by Supabase migration
history, but no matching migration files exist in this branch:

| Live version | Live migration name |
| --- | --- |
| 20261128092716 | universal_room_readiness_and_watchers_foundation |
| 20261128093548 | secure_match_watcher_invitation_and_membership_rpcs |
| 20261128094034 | persistent_game_room_sessions_and_members |
| 20261128094432 | universal_game_room_challenge_queue |
| 20261128094759 | universal_game_room_session_membership_rpcs |
| 20261128094903 | launch_universal_challenges_and_rotate_room_roles |
| 20261128094933 | auto_launch_accepted_challenges_when_room_is_idle |
| 20261128095307 | include_room_session_in_word_chain_payload |
| 20261128095348 | universal_room_gallery_access_and_watcher_reactions |
| 20261128095404 | return_watcher_payload_after_room_reaction |
| 20261128095535 | harden_room_challenge_expiry_and_queue_launch |

Do not invent replacement files from migration names. Restore the original SQL
from the source that applied these migrations, or explicitly establish a
verified schema baseline before any clean-database replay is attempted.

## Read-only schema findings

The live database currently has these universal room tables:

- `game_room_sessions`
- `game_room_members`
- `game_challenges`

The existing challenge table is pairwise:
`challenger_id` and `challenged_id` are required, with a distinct-player
constraint. Its status and queue constraints model pending, accepted, declined,
cancelled, expired and launched pair challenges.

The live `create_game_challenge` RPC currently permits only `word_chain`.
The existing launch RPC also launches a two-player Word Chain match. Preserve
these RPCs and their behaviour until generic replacements have been implemented
and verified.

The live `matches` table already has variable `min_players` and
`max_players`, plus a JSONB `game_state`; `match_participants` supports
multiple users and locks a representation scope/entity on a match participant.
This does not by itself provide parent activities, team assignments or
independent solo child sessions.

The current universal room member model has separate `player` and `watcher`
roles. Keep room membership and match/activity participation distinct.

## New additive migration on this branch

`202612110001_generic_game_activities_foundation.sql` introduces:

- `game_activities`: game-neutral parent activity and queue lifecycle.
- `game_activity_participants`: invitations, participation state, teams and
  representation confirmation/lock.
- `game_activity_teams`: activity-scoped teams.
- `game_activity_solo_sessions`: independent private child sessions/results.

The migration enables RLS and revokes direct anon/authenticated table access.
Future RPCs must mediate access and repeat all validation server-side.

This migration has **not** been applied to Supabase. It is not yet verified by
a database migration dry run or clean-database replay.

## Required reconciliation before deployment

1. Recover the exact SQL for the eleven missing universal-room migrations.
2. Compare their DDL, policies, grants and function definitions against the
   live schema.
3. Add the recovered files to repository history without changing their
   original version identifiers or contents.
4. Verify the repository's earlier migration history also reproduces the live
   baseline; do not assume matching names imply matching SQL.
5. Replay on a disposable Supabase project or local database.
6. Only then review and deploy the generic activity foundation and subsequent
   RPC migrations with explicit approval.

## Safety invariants for generic RPCs

- Do not alter legacy Word Chain RPC signatures or existing invite behaviour
  during the first generic implementation.
- The server resolves and validates active room membership and game
  configuration; client-provided user IDs cannot grant room membership.
- The game-level maximum may be unbounded; room capacity is a separate
  operational setting.
- Shared matches and independent solo child sessions have distinct lifecycles.
- Team membership must be activity-scoped and every participant assigned at
  most once.
- Representation is explicitly confirmed by each participant and locked by
  the server before scoring. An unrepresented activity must not create
  organisational leaderboard credit.
- Watchers are not silently added as game participants.
- Score writes must be idempotent and preserve personal history independently
  from organisational score destinations.

## Recovery investigation update (2026-12-11)

A second recovery pass checked the GitHub repository rather than relying only
on the current working tree:

- The repository has only the `main` and
  `feature/ludo-no-legal-move` branches.
- GitHub code search for the first missing migration version
  (`20261128092716`) and its exact migration name returned no files.
- GitHub commit search for that migration version returned no matching commit.
- The current feature branch therefore does not contain a recoverable copy of
  the eleven SQL files in its visible branch history.

This is not proof that no copy exists elsewhere. The remaining authoritative
recovery sources are:

1. The original Chromebook checkout, including untracked files, shell history,
   editor local history and any project backup/archive.
2. Supabase CLI migration files or deployment working directory used on the
   machine that applied the migrations.
3. A source-control commit, pull-request branch, CI artifact or release archive
   from the earlier repository incarnation.
4. A database backup or schema export containing the DDL, policies, triggers,
   indexes, grants and complete function definitions. A schema dump can help
   reconstruct a verified baseline, but it is not a substitute for the original
   ordered migration scripts when replay history is required.

### Verified live RPC security snapshot

The live definitions inspected for this audit include
`create_game_room_session`, `invite_game_room_member`,
`accept_game_room_invitation` and `launch_next_game_challenge`.

They are all `SECURITY DEFINER`, use an empty `search_path`, and currently
grant execution to `authenticated` while denying it to `anon`. The inspected
definitions resolve the acting user with `auth.uid()` and reject unauthenticated
calls. Preserve this posture in new RPCs; do not copy function bodies blindly.

The database-session settings `pgrst.db_schemas` and
`pgrst.db_extra_search_path` were not exposed through the read-only SQL
session (both returned null). The PostgREST exposed-schema configuration must
therefore be checked in Supabase project API settings or the project's
configuration source before choosing the final RPC schema.

### Current decision

**Migration recovery remains blocked.** Do not create placeholder SQL files
with the missing timestamps, mark migrations as applied, or deploy the generic
activity foundation. The safe next action is to obtain the original migration
SQL or a verified full schema export from one of the recovery sources above.


## Recovery completed from Supabase migration history (2026-12-11)

**This section supersedes the earlier statement that recovery was blocked.**
The earlier GitHub-only search was insufficient: Supabase's
`supabase_migrations.schema_migrations` table retains the original
`statements` array for each applied migration. Those stored statements were
read directly from the live project and restored as migration files on the
feature branch.

All eleven files have now been restored under their original version and name:

- `20261128092716_universal_room_readiness_and_watchers_foundation.sql`
- `20261128093548_secure_match_watcher_invitation_and_membership_rpcs.sql`
- `20261128094034_persistent_game_room_sessions_and_members.sql`
- `20261128094432_universal_game_room_challenge_queue.sql`
- `20261128094759_universal_game_room_session_membership_rpcs.sql`
- `20261128094903_launch_universal_challenges_and_rotate_room_roles.sql`
- `20261128094933_auto_launch_accepted_challenges_when_room_is_idle.sql`
- `20261128095307_include_room_session_in_word_chain_payload.sql`
- `20261128095348_universal_room_gallery_access_and_watcher_reactions.sql`
- `20261128095404_return_watcher_payload_after_room_reaction.sql`
- `20261128095535_harden_room_challenge_expiry_and_queue_launch.sql`

Each restored file was fetched back from GitHub and compared with the SQL
reconstructed from its stored Supabase `statements` array. All eleven SQL
contents matched after normalizing only the leading whitespace before the
first statement; the recorded SQL statements themselves were preserved.

The recovery used the database's recorded migration statements, not a
reconstruction from current table definitions or RPC names. This restores the
recorded SQL content for these eleven migration entries; only leading
whitespace before each file's first statement was normalized.

The files were committed only to `feature/ludo-no-legal-move`. The latest
recovery-file commit is
`60bf89ef58bfffbe52666a42a4f37934ea3ac037`.

### Remaining verification before deployment

- Review the recovered SQL as a chronological sequence, including the later
  replacements of `create_game_challenge`,
  `respond_game_challenge`, `launch_next_game_challenge` and the Word Chain
  payload/reaction functions.
- Compare the complete local migration chain against the live schema and
  migration history, including all earlier entries.
- Replay the full chain on a disposable database and run app/database tests.
- Keep the generic activity foundation unapplied until that replay succeeds
  and deployment is explicitly approved.

No live database migration was applied, no live data was changed, and nothing
was merged into `main`. Typecheck and automated tests remain unverified.


## Full migration-history reconciliation (2026-12-11)

A complete read of `supabase_migrations.schema_migrations` returned **49 applied
migration records**, not 47. The earlier count was incomplete. The feature
branch now has one root-level SQL migration file for every one of those 49
live migration versions, with no missing or extra versioned files.

The 49 canonical files were assembled from the SQL `statements` retained by
Supabase for each applied migration. The five existing index migrations that
already matched their live recorded SQL were retained. The eleven universal
room migrations and the remaining missing historical migrations were restored
under their original version/name identifiers.

### Superseded repository files

Seventeen older migration files previously in the root
`supabase/migrations/` directory did not match the corresponding live
migration record by exact SQL content and/or used a different timestamp/name.
They have been moved out of the active migration directory and preserved in:

- `docs/architecture/legacy-migration-source-snapshot-part-1.md`
- `docs/architecture/legacy-migration-source-snapshot-part-2.md`

These snapshots preserve the prior branch sources for review. The pre-snapshot
Git history also retains the original files. This avoids letting Supabase CLI
treat divergent historical files as additional migrations on a clean replay.

### Current active migration directory

The active directory now contains:

- 49 canonical migration files corresponding to the 49 live Supabase history
  records, in original version order.
- 3 additional, not-yet-applied project migrations retained for future review:
  `202611280001_personal_game_history.sql`,
  `202612100001_extend_personal_game_history_for_ludo.sql`, and
  `202612110001_generic_game_activities_foundation.sql`.

The current GitHub tree check confirmed 52 active SQL files total, exactly 49
versioned live-history files, no missing live version identifiers, and no
extra versioned migration identifiers.

### What this does and does not establish

This restores a source-controlled migration sequence that corresponds to the
live project's recorded migration history. It does **not** yet prove that a
fresh database can replay every migration successfully. That requires a
disposable PostgreSQL/Supabase database and the project's actual extensions,
roles, auth schema, and Supabase-specific environment.

Before deployment of any new migration:

1. Run Supabase CLI migration listing/status and confirm the local/remote
   histories align without applying anything.
2. Replay the 49 canonical historical migrations on a disposable Supabase
   environment with matching extensions and auth prerequisites.
3. Apply the three future migrations in order on that disposable environment.
4. Run database and application regression tests, especially membership,
   Word Chain, fellowship rooms, universal rooms/watchers, personal history,
   and score-ledger behaviour.
5. Inspect any replay failure and correct the source only after comparing it
   with the live database's recorded statements and schema.
6. Request explicit approval before any live deployment.

The 17 superseded files were archived rather than discarded. No live database
changes were made, no migration was deployed, and nothing was merged into
`main`.


## Automated replay check added (2026-12-11)

Added `supabase/config.toml` with local PostgreSQL major version 17 and the
minimum API/Auth settings needed for a local Supabase migration environment.
Added `.github/workflows/database-migrations.yml`, which starts local
Supabase services, runs `supabase db reset --local` against a clean database,
then prints `supabase migration list --local`.

The workflow was triggered by the feature-branch push and is currently
reported by GitHub Actions as **in progress**. Its clean replay has not yet
completed, so no successful replay or migration validation is claimed.

The feature branch remains separate from `main`; no live Supabase migration
has been applied.
