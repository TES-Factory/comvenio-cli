import {
  protectedResourceMetadataUrl,
  type HttpsUrl,
  type OAuthEnvironment,
} from "@comvenio/auth";
import {
  OAUTH_SCOPE_VALUES,
  type OAuthScope,
  type UUID,
} from "@comvenio/connector-contracts";

import type { AuthChallenge } from "./types.ts";

const KNOWN_SCOPES = new Set<string>(OAUTH_SCOPE_VALUES);

export function createAuthChallenge(input: {
  environment: OAuthEnvironment;
  request_id: UUID;
  required_scopes: readonly OAuthScope[];
  public_origin?: HttpsUrl;
  /** Protected resource below public_origin (e.g. `<origin>/cli`); defaults to the origin. */
  resource?: HttpsUrl;
}): AuthChallenge {
  const requiredScopes = [...new Set(input.required_scopes)].sort();
  if (requiredScopes.length === 0 || !requiredScopes.every((scope) => KNOWN_SCOPES.has(scope))) {
    throw new Error("Die OAuth-Challenge enthält ungültige Scopes.");
  }
  const resourceMetadata = protectedResourceMetadataUrl(
    input.environment,
    input.public_origin,
    input.resource,
  );
  return Object.freeze({
    status: 401 as const,
    request_id: input.request_id,
    resource_metadata: resourceMetadata,
    required_scopes: requiredScopes,
    www_authenticate: `Bearer resource_metadata="${resourceMetadata}", scope="${requiredScopes.join(" ")}"`,
    message: "Verbinde Comvenio, um diese private oder schreibende Aktion auszuführen.",
  });
}
