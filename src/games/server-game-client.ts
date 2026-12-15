import type { SupabaseClient } from "@supabase/supabase-js";

export type ServerGameActionJson =
  | string
  | number
  | boolean
  | null
  | ServerGameActionJson[]
  | { [key: string]: ServerGameActionJson };

export type ServerGameActionRequest = {
  matchId: string;
  requestId: string;
  expectedRevision: number;
  intent: { [key: string]: ServerGameActionJson };
};

export type ServerGameActionMatchView = {
  id: string;
  status: string;
  stateRevision: number;
  state: ServerGameActionJson;
  result: ServerGameActionJson | null;
};

export type ServerGameActionResponse = {
  committed: true;
  idempotentRetry?: true;
  commit: ServerGameActionJson;
  match: ServerGameActionMatchView;
};

/**
 * Sends an untrusted player intent to the authenticated server runtime.
 * The caller must supply a stable requestId and the revision it last loaded.
 * This helper deliberately does not accept client state, scores, or actor IDs.
 */
export async function submitServerGameAction(
  client: SupabaseClient,
  request: ServerGameActionRequest,
): Promise<ServerGameActionResponse> {
  if (!request.matchId || !request.requestId) {
    throw new Error("A match ID and stable request ID are required.");
  }
  if (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0) {
    throw new Error("The expected state revision must be a non-negative integer.");
  }
  if (!request.intent || typeof request.intent !== "object" || Array.isArray(request.intent)) {
    throw new Error("A game action intent must be an object.");
  }

  const { data, error } = await client.functions.invoke<ServerGameActionResponse>(
    "server-game-action",
    { body: request },
  );
  if (error) throw error;
  if (!data || data.committed !== true || !data.match ||
      !Number.isSafeInteger(data.match.stateRevision) ||
      data.match.stateRevision < 0 || !("state" in data.match)) {
    throw new Error("The server returned an invalid game-action response.");
  }
  return data;
}
