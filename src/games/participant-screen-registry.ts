/**
 * Participant screens are registered independently from game engines.
 * A game can have a trusted server adapter without being exposed in the app
 * until its participant experience is registered and verified.
 */
export type ParticipantScreenId = "ludo";

export type ParticipantScreenRegistration = {
  gameCode: string;
  screenId: ParticipantScreenId;
  title: string;
};

const registrations: Record<string, ParticipantScreenRegistration> = {
  ludo: { gameCode: "ludo", screenId: "ludo", title: "Ludo" },
};

export function getParticipantScreen(gameCode: string): ParticipantScreenRegistration | null {
  return registrations[gameCode] ?? null;
}

export function listParticipantScreenGameCodes(): readonly string[] {
  return Object.keys(registrations).sort();
}
