# Kimeza Play — Organisation-Scoped Rooms and Visitor Participation

**Status:** Architecture contract established; database and app integration pending  
**Scope:** Buddy Groups, Clubs, Zones and Districts  
**Audience:** Rotary and Rotaract platform members only

## 1. Three independent concepts

Every room belongs to exactly one host organisation at one hierarchy level. That host scope is separate from a participant's home membership and from the representation selected for a match.

- **Host organisation:** the Buddy Group, Club, Zone or District that owns the room and controls access.
- **Participant relationship:** host member or visitor, evaluated for this room at admission.
- **Match representation:** none/individual, Buddy Group, Club, Zone or District, explicitly selected and confirmed before the match and locked for that match.

A visitor remains a full member of their own club. Visitor status never transfers membership or historical scores.

## 2. Buddy Groups are always club sub-groups

A Buddy Group is not an independent organisation. Every Buddy Group belongs to exactly one Club, and its parent club is mandatory.

- The database must store a non-null `club_id` on every Buddy Group with a foreign key to `clubs.id`.
- A Buddy Group room retains the Buddy Group as its immediate host identity, but inherits organisational authority and hierarchy through that parent Club.
- A Buddy Group cannot be created as a Zone- or District-level entity, nor can it exist without a parent Club.
- A Buddy Group member must have an active membership in the exact parent Club. Being a Kimeza member or belonging to a different Club is not enough.
- Club membership does not automatically make someone a Buddy Group member; the Buddy Group's own membership remains explicit.
- If a person's parent-Club membership ends or transfers, their Buddy Group membership must be suspended/revoked or explicitly reassessed. It must never carry over silently to another Club.
- Buddy Group competitions and analytics retain both the Buddy Group ID and parent Club ID. The parent Club is included in host authority and attribution, not treated as a second independent host.

These conditions must be enforced in database constraints/triggers and admission RPCs, not only in application screens. The TypeScript host contract also requires `parentClubId` for Buddy Group hosts.

The dashboard's Buddy Groups description has been corrected so it no longer promises cross-club groups; it now describes groups within a member's own Club.

The additive migration `202612150004_buddy_groups_parent_club.sql` has been prepared but not applied. Its version was moved to 150004 to avoid colliding with the existing Ludo engine-version migration at 150002. It adds the required Club foreign key, refuses unresolved null parent IDs, validates creators and invited/active group members against active parent-Club membership, automatically adds the creator as the first group member, ends group memberships when that Club membership ends or transfers, prevents changing a group's parent Club, and removes permanent creator-only visibility bypasses so group visibility follows active membership. A focused migration test is included in the test suite.

**Existing-data inspection:** the live database currently has zero rows in both `buddy_groups` and `buddy_group_members`. The current `buddy_groups` table has no parent-club column; `buddy_group_members` permits the text statuses `invited`, `active`, `declined` and `left`. The current private active-member helper checks only the Buddy Group membership row and does not verify active membership in a parent Club. Current RLS exposes SELECT policies for the group tables but no direct INSERT/UPDATE policies, and there are no public Buddy Group RPCs in the inspected schema.

Therefore the parent-club column can be introduced as required for new groups without inventing a backfill mapping. If any groups are created before the migration is deployed, the migration must stop for explicit resolution rather than guessing a parent Club. The migration must also replace the private active-member helper so it checks both active group membership and active membership in the exact parent Club, and add a database-side membership-change safeguard that marks affected Buddy Group memberships `left` when their parent-Club membership ceases to be active.

## 3. Initial capacity policy by host level

| Host scope | Default total members | Maximum total members | Default active players | Maximum active players |
|---|---:|---:|---:|---:|
| Buddy Group | 20 | 30 | 16 | 24 |
| Club | 100 | 200 | 80 | 160 |
| Zone | 300 | 500 | 240 | 400 |
| District | 1,000 | 2,000 | 800 | 1,600 |

Total members include players and watchers. Active-player capacity counts only members with an active player seat. Game-specific player rules remain separate; no universal four-player limit is permitted.

The club default of 100 total members and adjustable ceiling of 200 are explicit. The other levels are initial operating defaults and may be tuned by the platform administrator within their ceilings. Hosts select only approved capacity pairs. Capacity changes cannot evict current members or reduce a room below current occupancy.

## 4. Visitor admission and host control

Visitors must already be authenticated Kimeza platform members. This does not create a public or unauthenticated guest path.

Each room has a host-controlled visitor policy:

- **members_only:** only members of the host organisation may enter.
- **host_approval:** a visitor may request access; a host must approve, or the host may invite them.
- **invite_only:** a visitor enters only after accepting a host-issued invitation.

The recommended default is host_approval. A host may tighten it. A room code alone must never bypass visitor policy. Admission, invitation acceptance, capacity and membership checks must be enforced by database RPCs/transactions, not only by the UI.

An admitted visitor receives the same player or watcher choice and game-rule eligibility as a host member. Visitor status must not reduce game capability, change turn order, or change fair-play treatment.

## 5. Visit records and immutable attribution

A visit is separate from room membership. It begins when an approved visitor becomes an active room member and ends when they leave, are removed, or the room closes.

Record the visitor account, host scope/ID/name snapshot, parent Club ID for Buddy Group hosts, home club/zone/district IDs and name snapshots at visit start, start/end timestamps, admission method and approving host, games played, and personal points earned.

Home organisation fields are snapshots. A later club transfer must not rewrite old visit history. Host snapshots remain stable if an organisation is renamed.

The visit record is not a second score ledger. Visit points are derived from canonical score-ledger entries linked to a visit and the match/participant idempotency key. Never increment a second point balance.

## 6. Scoring and representation

Visitor points are personal by default. They do not benefit the host organisation, the visitor's home club, the host's Zone or District, or any other hierarchy merely because the visitor attended.

This does not override official representation rules. Before a match, each participant may select an eligible representation and explicitly confirm it. The match stores a locked representation snapshot. A visitor receives organisational credit only when the existing eligibility rules independently permit that representation and the visitor confirms it. Otherwise the award remains individual/personal.

Room ownership, visitor status and invitations are never evidence of official representation. A host cannot silently claim a visitor's points.

## 7. Visitor dashboard

The member's My Visits view should include total visits, distinct organisations visited by hierarchy level, games played during visits, personal points earned during visits, visit history with host/date/games/points, frequent hosts and recent visits. Historical visits remain visible after a club transfer.

## 8. Host visitor analytics

Authorised host leaders should see total and unique visitors, repeat/frequent visitors, visitor games, personal points earned by visitors during visits, source organisations based on the home snapshot, activity by date range, and visit/game history.

Label the points metric **personal points earned by visitors**. It is an engagement measure, not points earned by or credited to the host. Visitor-level detail is restricted to authorised host leaders.

## 9. Database boundaries

Implementation must add organisation scope and capacity to room sessions, host-controlled visitor policy, visit records with immutable snapshots, and a visit attribution reference on score-ledger awards.

Every room create/admission RPC must verify authenticated active platform membership, approved host organisation, creator/host authority, visitor policy/approval, capacity, and no duplicate active visit.

Buddy Group parent-Club membership must be checked at creation, member admission, and room admission. Parent-Club changes must be restricted to an authorised Club/platform administrator and must trigger revalidation of all group members and open rooms.

All score writes use the locked match representation and visit attribution. A non-official visitor award uses the individual destination only. Host analytics aggregate canonical score-ledger rows, never a second balance.

The live legacy room RPCs have also been inspected. The current room-code join path accepts any authenticated user with any active Club membership and does not check the room's host; it can therefore bypass host approval/invitation. Invitation creation currently permits any active room member to invite, without host-level visitor authority checks. Invitation acceptance checks for any active Club membership rather than membership in the host organisation. These behaviours must be replaced for scoped rooms: room-code discovery may create a visitor access request but must not itself admit the visitor; only an authorised host approver or accepted host-issued invitation may complete admission. Invite permissions must be derived from host authority, not merely active room membership.

Legacy rooms without an organisation scope remain explicitly legacy/unscoped until closed. Do not silently assign them to the creator's current club. Regression-test Word Chain before changing shared membership triggers or RPCs.

## 10. Implementation sequence

1. Add and test scope, visitor, capacity and attribution contracts, including Buddy Group parent-Club invariants.
2. Add an additive schema migration for mandatory Buddy Group parentage, scoped rooms, per-scope capacity, visitor access and visit records.
3. Replace global capacity RPCs with scope-aware policy lookup and host administration.
4. Update room creation to select an organisation the creator may host.
5. Enforce host membership or visitor approval in join/invite/accept RPCs; Buddy Group membership must also match active parent-Club membership.
6. Add visit start/end lifecycle and immutable snapshots.
7. Attach visit IDs to canonical personal score-ledger awards without changing official scoring.
8. Add My Visits and host visitor analytics.
9. Test transfers, Buddy Group membership invalidation, re-entry, concurrent admission, score idempotency and legacy Word Chain.
10. Enable games only after server runtime and client screens are fully verified.

The global capacity migration currently in the branch must be revised before deployment; it is not compatible with organisation-specific capacity and visitor policy as written. No live database migration is applied by this document.


## 10. Implementation and live-database rollout notes

The next additive schema foundation is `202612150005_organisation_room_scope_and_visits_foundation.sql`. It introduces nullable host-scope fields so existing rooms remain explicitly legacy/unscoped, separate visitor access requests, visit records with host and home-organisation snapshots, optional visit attribution on canonical score-ledger rows, and a platform-controlled capacity policy per host scope. It deliberately does not guess ownership for any existing room.

The scope capacity defaults and selectable pairs are:
- Buddy Group: 20/16 or 30/24.
- Club: 100/80, 150/120 or 200/160.
- Zone: 300/240, 400/320 or 500/400.
- District: 1,000/800, 1,500/1,200 or 2,000/1,600.

The first number is total room members (players and watchers); the second is active player seats. These are separate from each game's player-count rules.

**Live database status:** the inspected production migration history currently ends at `20261128095535`. The Buddy Group parent-Club migration, platform capacity migrations and the new organisation-room foundation are all pending. The live room tables do not yet contain the branch's capacity columns or the new scope/visit fields. No migration has been applied during this inspection.

The live schema also has Club administrator records and a platform-admin helper, but no Zone- or District-administrator tables were found. Until hierarchy-level administrator records are designed, room creator authority will be explicit and scoped to the room; platform administration remains the override. The room RPC migration must not invent Zone/District administrators or grant every member of a hierarchy unrestricted room-management powers.

New public-schema tables must remain inaccessible by direct client table access unless a specific RLS policy and grant are deliberately introduced. Visitor requests and visit records are intended to be accessed through authorised RPCs. This follows Supabase's October 2026 Data API exposure change: new public tables are not automatically exposed by default.

### Remaining implementation sequence

1. Finish the scope-aware capacity administration and validation RPCs.
2. Add host eligibility checks for Buddy Group, Club, Zone and District creation.
3. Replace legacy room-code admission for newly scoped rooms with member admission, visitor requests, or invitation-only admission; retain legacy behavior only for explicitly unscoped rooms until they close.
4. Restrict invitation, approval, rejection and room closure to the room creator/authorised host or platform administrator.
5. Start and end visitor records transactionally with room membership, snapshot home/host organisations, and attach visit IDs to canonical score awards.
6. Update room UI and generated database types to use the new RPC contract.
7. Add integration checks for concurrent admissions, transfers, visitor history, and legacy Word Chain compatibility.

The schema foundation and its static migration tests are in the branch, but neither it nor the Buddy Group migration is deployed. The older global capacity migration must be reconciled with per-scope capacity before any of these migrations are applied to the live database.
