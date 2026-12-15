import type { ComponentType } from "react";
import type { ParticipantScreenId } from "../../../src/games/participant-screen-registry";
import { LudoParticipantScreen, type LudoParticipantScreenProps } from "./ludo";

const components: Record<ParticipantScreenId, ComponentType<LudoParticipantScreenProps>> = {
  ludo: LudoParticipantScreen,
};

export function getParticipantScreenComponent(
  screenId: ParticipantScreenId,
): ComponentType<LudoParticipantScreenProps> | null {
  return components[screenId] ?? null;
}
