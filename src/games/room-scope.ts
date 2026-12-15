/**
 * Organisation scope and visitor policy for universal Kimeza rooms.
 * Host scope is separate from home membership and match representation.
 */
export type RoomOrganisationScope = "buddy_group" | "club" | "zone" | "district";
export type VisitorAccessPolicy = "members_only" | "host_approval" | "invite_only";
export type RoomParticipantRelationship = "host_member" | "visitor";

export type OrganisationCapacityPolicy = {
  scope: RoomOrganisationScope;
  defaultMaxMembers: number;
  maxMembersCeiling: number;
  defaultMaxActivePlayers: number;
  maxActivePlayersCeiling: number;
  options: Array<{ maxMembers: number; maxActivePlayers: number }>;
};

/** Total seats include watchers; player seats are independently limited. */
export const ORGANISATION_CAPACITY_POLICIES: Record<RoomOrganisationScope, OrganisationCapacityPolicy> = {
  buddy_group: {
    scope: "buddy_group", defaultMaxMembers: 20, maxMembersCeiling: 30,
    defaultMaxActivePlayers: 16, maxActivePlayersCeiling: 24,
    options: [{ maxMembers: 20, maxActivePlayers: 16 }, { maxMembers: 30, maxActivePlayers: 24 }],
  },
  club: {
    scope: "club", defaultMaxMembers: 100, maxMembersCeiling: 200,
    defaultMaxActivePlayers: 80, maxActivePlayersCeiling: 160,
    options: [
      { maxMembers: 100, maxActivePlayers: 80 },
      { maxMembers: 150, maxActivePlayers: 120 },
      { maxMembers: 200, maxActivePlayers: 160 },
    ],
  },
  zone: {
    scope: "zone", defaultMaxMembers: 300, maxMembersCeiling: 500,
    defaultMaxActivePlayers: 240, maxActivePlayersCeiling: 400,
    options: [
      { maxMembers: 300, maxActivePlayers: 240 },
      { maxMembers: 400, maxActivePlayers: 320 },
      { maxMembers: 500, maxActivePlayers: 400 },
    ],
  },
  district: {
    scope: "district", defaultMaxMembers: 1000, maxMembersCeiling: 2000,
    defaultMaxActivePlayers: 800, maxActivePlayersCeiling: 1600,
    options: [
      { maxMembers: 1000, maxActivePlayers: 800 },
      { maxMembers: 1500, maxActivePlayers: 1200 },
      { maxMembers: 2000, maxActivePlayers: 1600 },
    ],
  },
};

/**
 * A Buddy Group is a club sub-group, never an independent organisation.
 * Its parent club is required in the type system as well as in the database.
 */
export type RoomOrganisation =
  | { scope: "buddy_group"; entityId: string; name: string; parentClubId: string }
  | { scope: "club" | "zone" | "district"; entityId: string; name: string };

export type VisitorHomeOrganisationSnapshot = {
  clubId: string | null; clubName: string | null;
  zoneId: string | null; zoneName: string | null;
  districtId: string | null; districtName: string | null;
};
export type RoomVisitAttribution = {
  visitorUserId: string;
  host: RoomOrganisation;
  homeAtJoin: VisitorHomeOrganisationSnapshot;
  startedAt: string;
  endedAt: string | null;
};
export type VisitPointAttribution = {
  visitId: string; matchId: string; participantId: string; userId: string;
  points: number; destination: "individual";
};

/** A Buddy Group member must have an active membership in its exact parent club. */
export function isEligibleBuddyGroupMember(input: {
  parentClubId: string | null | undefined;
  activeClubIds: readonly string[];
}): boolean {
  return Boolean(input.parentClubId && input.activeClubIds.includes(input.parentClubId));
}

/** A group cannot be treated as a standalone club, zone or district host. */
export function validateBuddyGroupHost(input: {
  buddyGroupId: string | null | undefined;
  parentClubId: string | null | undefined;
}): string[] {
  const issues: string[] = [];
  if (!input.buddyGroupId) issues.push("A Buddy Group host requires a Buddy Group ID.");
  if (!input.parentClubId) issues.push("A Buddy Group must belong to exactly one parent club.");
  return issues;
}

export function isPersonalVisitAward(award: VisitPointAttribution): boolean {
  return award.destination === "individual" && award.points >= 0 &&
    Boolean(award.visitId && award.matchId && award.participantId && award.userId);
}

export function validateOrganisationCapacityPolicy(policy: OrganisationCapacityPolicy): string[] {
  const issues: string[] = [];
  const positive = (n: number) => Number.isInteger(n) && n > 0;
  if (!positive(policy.defaultMaxMembers) || !positive(policy.maxMembersCeiling) ||
      policy.defaultMaxMembers > policy.maxMembersCeiling) {
    issues.push("Total-member default and ceiling must be positive, and the default cannot exceed the ceiling.");
  }
  if (!positive(policy.defaultMaxActivePlayers) || !positive(policy.maxActivePlayersCeiling) ||
      policy.defaultMaxActivePlayers > policy.maxActivePlayersCeiling ||
      policy.maxActivePlayersCeiling > policy.maxMembersCeiling) {
    issues.push("Active-player default and ceiling must be positive and remain within the total-member ceiling.");
  }
  if (!Array.isArray(policy.options) || policy.options.length === 0) {
    issues.push("At least one approved capacity option is required.");
    return issues;
  }
  const seen = new Set<string>();
  for (const option of policy.options) {
    if (!positive(option.maxMembers) || !positive(option.maxActivePlayers)) {
      issues.push("Every capacity option must use positive whole numbers.");
      continue;
    }
    if (option.maxActivePlayers > option.maxMembers ||
        option.maxMembers > policy.maxMembersCeiling ||
        option.maxActivePlayers > policy.maxActivePlayersCeiling) {
      issues.push("A capacity option exceeds its scope's approved ceilings.");
    }
    const key = String(option.maxMembers) + ":" + String(option.maxActivePlayers);
    if (seen.has(key)) issues.push("Capacity options must not contain duplicates.");
    seen.add(key);
  }
  const defaultKey = String(policy.defaultMaxMembers) + ":" + String(policy.defaultMaxActivePlayers);
  if (!seen.has(defaultKey)) issues.push("The default capacity pair must also be an approved option.");
  return issues;
}

export function resolveRoomParticipantRelationship(input: {
  userIsPlatformMember: boolean; belongsToHostOrganisation: boolean;
}): RoomParticipantRelationship | null {
  if (!input.userIsPlatformMember) return null;
  return input.belongsToHostOrganisation ? "host_member" : "visitor";
}

export function canAdmitVisitor(input: {
  policy: VisitorAccessPolicy; invitationAccepted: boolean; hostApproved: boolean;
}): boolean {
  if (input.policy === "members_only") return false;
  if (input.policy === "invite_only") return input.invitationAccepted;
  return input.invitationAccepted || input.hostApproved;
}
