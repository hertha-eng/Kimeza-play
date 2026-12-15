# Kimeza Play — Agent Instructions

Read `docs/PROJECT_STATUS.md` before making project changes.

## Product invariants — never violate these
- Kimeza Play is exclusively for Rotary and Rotaract club members; it is not public/open gaming.
- Membership is club-controlled through invitation codes and/or admin-approved requests.
- Before every match, each participant must actively choose and confirm casual/unrepresented, Buddy Group, club, zone, or district representation.
- Never silently select or confirm casual play on a participant's behalf.
- The server must verify representation membership and lock each destination at launch.
- Casual/unrepresented matches must never award organisational leaderboard points.
- Personal match history remains attached to the user account after club transfer.
- Points already credited to an old club stay with that club and never transfer to a new club.
- Never enable team play unless that game's team rules and assignment are fully configured and validated.
- Game player counts are configuration-driven. Do not assume a two- or four-player universal limit.
- Preserve working legacy Word Chain behaviour until equivalent generic behaviour is tested.

## Architecture rules
- Build shared rooms, invitations, readiness, representation, lifecycle, timers, scoring, history, and multiplayer infrastructure once.
- Game engines own game rules/state/actions/results, not identity, permissions, representation, or organisational scoring.
- A game is launchable only when its configuration, engine, route, and backend lifecycle are all ready.
- Keep changes additive and avoid redesigning or removing existing functionality.

## Required workflow
1. Inspect the current branch, git status, relevant code, migrations, and tests before editing.
2. Work in a feature branch. Never merge or deploy without explicit user approval.
3. Make coherent groups of changes; avoid asking the user to copy large files when repository access is available.
4. Run `npm run typecheck` and `npm test`; add focused tests for every new rule.
5. Report what changed, exact test results, what remains unverified, and the next concrete action.
6. Do not claim a Supabase migration is deployed because it exists in GitHub. Verify live migration state and current official Supabase docs before any database change.
7. Never expose secrets or commit environment files.

## Project commands
- `npm run typecheck`
- `npm test`
- `npm run test:ludo`
- `npm run test:activity`
- `npm run test:architecture`

## Current working branch
`feature/universal-game-architecture-phase-2`
