# Kimeza Play — Seven-Day Delivery Sprint

**Sprint start:** 2026-12-15  
**Target:** A stable, demonstrable Rotary/Rotaract pilot release by 2026-12-22.  
**Working branch:** `feature/universal-game-architecture-phase-2`

## Delivery rule

Every day must end with a working, testable result. Do not expand the architecture unless a release blocker requires it. Preserve the universal game-engine contract and existing Word Chain behaviour.

This sprint targets a usable pilot, not the completion of all 28 planned games. Games without a complete participant screen, server engine, database readiness and end-to-end verification remain unavailable/coming soon; they must not be advertised as playable.

## Release scope

### Required for the pilot
- Sign-in and approved Rotary/Rotaract Club membership.
- Create, join, view, leave and close game rooms without breaking legacy Word Chain rooms.
- Enforce room capacity and separate watcher seats from active-player seats.
- Word Chain remains playable on its existing trusted runtime.
- Ludo is playable through the universal server-authoritative runtime, after its database migrations and Edge Functions are verified and deployed.
- Match representation is explicitly confirmed and locked; unrepresented play earns personal points only.
- Personal game history and canonical score records remain tied to the member account; old Club points remain with the old Club after a transfer.
- Platform-admin controls required to configure and safely operate the pilot.
- A repeatable smoke-test checklist and a rollback plan.

### Do not block the pilot on
- Implementing all 28 games.
- Advanced visitor analytics and every hierarchy-specific room management screen.
- SMS verification (explicitly deferred for cost reasons).
- Cosmetic redesigns that do not fix a usability or accessibility problem.

Visitor access must remain closed or restricted until its admission and attribution RPCs are complete and verified. Do not imply visitor functionality is live merely because its foundation tables exist.

## Seven-day sequence

### Day 1 — Stabilise and establish release gates
- Pull the latest feature branch.
- Run `npm run typecheck` and the complete `npm test` suite.
- Review all pending migrations in timestamp order against the live migration history.
- Confirm environment variables, Expo/EAS configuration and Edge Function secrets without exposing secrets.
- Record any blocker that prevents a clean pilot build.

**Exit gate:** typecheck and tests green; migration/deployment inventory documented; no unreviewed schema changes applied.

### Day 2 — Room and membership reliability
- Complete the scoped-room admission contract or deliberately limit pilot rooms to Club-member-only access.
- Verify room creation, code join, invitation, acceptance, watcher/player capacity, leave, close and expiry.
- Preserve legacy unscoped Word Chain rooms; never infer a host Club for them.
- Confirm only the room host/authorised administrator can invite, approve, reject or close.

**Exit gate:** room lifecycle tests pass; no visitor bypass; existing Word Chain rooms remain compatible.

### Day 3 — Ludo end-to-end
- Review and sequence the generic runtime and Ludo-readiness migrations.
- Deploy database changes only after explicit approval and a verified backup/rollback plan.
- Deploy the two server runtime Edge Functions.
- Test two-player and 3–4-player Ludo, turns, captures, safe squares, three sixes, exact finish, both finish modes and final scoring.
- Verify participant-only state reads and retry/idempotency behaviour.

**Exit gate:** a real room-to-match Ludo game completes and records canonical scores.

### Day 4 — Scores and personal history
- Verify Word Chain and Ludo score awards, idempotency and representation destinations.
- Verify personal history is account-based and survives Club transfer.
- Verify old-Club points do not move into the new Club leaderboard.
- Expose only history/statistics that have real backing queries and data.

**Exit gate:** personal match history and organisational score attribution reconcile with the canonical ledger.

### Day 5 — Pilot usability and administration
- Test member onboarding, room discovery, room instructions, errors and empty states.
- Verify platform-admin capacity configuration and safe policy changes.
- Check the app on the actual target device/browser sizes.
- Fix release-blocking crashes, broken routes, permission errors and misleading controls.

**Exit gate:** a new member can sign in, enter an approved Club, join a room and complete a supported game without developer intervention.

### Day 6 — Release candidate
- Build the Android pilot APK and the required iOS build target.
- Install and smoke-test the actual build, not only Expo development mode.
- Verify production environment configuration, database migration state, Edge Function versions and access policies.
- Prepare a short known-limitations note and rollback instructions.

**Exit gate:** installable release candidate passes the smoke-test checklist.

### Day 7 — Final acceptance and handover
- Run the full regression suite and the release smoke tests.
- Resolve only critical/high-severity defects; defer cosmetic enhancements.
- Confirm backups, rollback steps, support contact and pilot member instructions.
- Obtain the user's final approval before production release.

**Exit gate:** user-approved pilot release with documented limitations and a clear next sprint.

## Non-negotiable safeguards
- Never apply migrations or deploy Edge Functions to the live project without explicit user approval.
- Never expose service-role credentials or secrets in client code, logs or chat.
- Never enable a game unless its exact engine/rules version, database readiness, participant screen and server runtime are all present.
- Never let room membership silently grant official Club, Zone or District representation.
- Never count visitors' personal points as host-organisation points.
- Never change or delete existing Word Chain behaviour as a shortcut.

## Current verified checkpoint — 2026-12-15
The user reports that `npm run typecheck` and the full `npm test` suite pass on commit `73c2026`. The new organisation-room foundation migration tests pass. These are repository-level checks only. The organisation-room migration, capacity migrations, generic server runtime migrations and Ludo readiness migration have not been applied to the live Supabase project; Edge Function deployment and real device/end-to-end testing remain separate release gates.
