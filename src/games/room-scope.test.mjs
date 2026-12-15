import test from "node:test";
import assert from "node:assert/strict";
import {
  ORGANISATION_CAPACITY_POLICIES, validateOrganisationCapacityPolicy,
  isPersonalVisitAward, resolveRoomParticipantRelationship, canAdmitVisitor,
} from "./room-scope.ts";

test("defines distinct capacity defaults and ceilings for every hierarchy", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(ORGANISATION_CAPACITY_POLICIES).map(([scope, p]) =>
    [scope, [p.defaultMaxMembers, p.maxMembersCeiling]])), {
    buddy_group: [20, 30], club: [100, 200], zone: [300, 500], district: [1000, 2000],
  });
  for (const policy of Object.values(ORGANISATION_CAPACITY_POLICIES)) {
    assert.deepEqual(validateOrganisationCapacityPolicy(policy), []);
  }
});

test("club room defaults to 100 members and is adjustable to 200", () => {
  const policy = ORGANISATION_CAPACITY_POLICIES.club;
  assert.equal(policy.defaultMaxMembers, 100);
  assert.equal(policy.maxMembersCeiling, 200);
  assert.ok(policy.options.some(option => option.maxMembers === 200));
});

test("rejects over-capacity and duplicate options", () => {
  const base = ORGANISATION_CAPACITY_POLICIES.club;
  const issues = validateOrganisationCapacityPolicy({ ...base, options: [
    { maxMembers: 100, maxActivePlayers: 101 },
    { maxMembers: 100, maxActivePlayers: 80 },
    { maxMembers: 100, maxActivePlayers: 80 },
  ] });
  assert.ok(issues.some(issue => issue.includes("exceeds")));
  assert.ok(issues.some(issue => issue.includes("duplicates")));
});

test("distinguishes a platform visitor from a host member", () => {
  assert.equal(resolveRoomParticipantRelationship({ userIsPlatformMember: true, belongsToHostOrganisation: false }), "visitor");
  assert.equal(resolveRoomParticipantRelationship({ userIsPlatformMember: true, belongsToHostOrganisation: true }), "host_member");
  assert.equal(resolveRoomParticipantRelationship({ userIsPlatformMember: false, belongsToHostOrganisation: false }), null);
});

test("visitor admission respects host policy", () => {
  assert.equal(canAdmitVisitor({ policy: "members_only", invitationAccepted: true, hostApproved: true }), false);
  assert.equal(canAdmitVisitor({ policy: "invite_only", invitationAccepted: false, hostApproved: true }), false);
  assert.equal(canAdmitVisitor({ policy: "invite_only", invitationAccepted: true, hostApproved: false }), true);
  assert.equal(canAdmitVisitor({ policy: "host_approval", invitationAccepted: false, hostApproved: true }), true);
  assert.equal(canAdmitVisitor({ policy: "host_approval", invitationAccepted: false, hostApproved: false }), false);
});

test("visit points are attributable only to the visitor's personal destination", () => {
  const award = { visitId: "v1", matchId: "m1", participantId: "p1", userId: "u1", points: 12, destination: "individual" };
  assert.equal(isPersonalVisitAward(award), true);
  assert.equal(isPersonalVisitAward({ ...award, destination: "club" }), false);
  assert.equal(isPersonalVisitAward({ ...award, points: -1 }), false);
});
