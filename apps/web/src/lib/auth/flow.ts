import { consumeAuthFlow, insertAuthFlow, upsertVerifiedIdentity, type IdentityRecord } from "../db/auth-store";
import type { Database } from "../db/types";
import { GithubError, buildAuthorizeUrl, exchangeCodeForToken, fetchAuthenticatedUser, type FetchLike } from "./github";
import { createPkcePair, hashToken, randomToken, safeEqual } from "./pkce";
import { safeReturnTo } from "./return-to";
import { startSession } from "./session";

/**
 * The GitHub OAuth flow, with no auth library.
 *
 * Starting a sign-in creates a random flow token (kept in an HttpOnly cookie), a random state value
 * (sent to GitHub) and a PKCE verifier (kept on the server). The callback must bring back the same
 * browser's cookie and the matching state, once, within ten minutes. Only then is the code exchanged.
 */

export const FLOW_TTL_MS = 10 * 60_000;
const MAX_STATE_LENGTH = 128;
const MAX_CODE_LENGTH = 256;

export interface SignInDeps {
  readonly db: Database;
  readonly secret: string;
  readonly github: { readonly clientId: string; readonly clientSecret: string; readonly redirectUri: string };
  readonly fetch: FetchLike;
  readonly now: () => Date;
}

export type SignInErrorCode = "flow_missing" | "flow_expired" | "state_mismatch" | "github_denied" | "github_unavailable";

export class SignInError extends Error {
  constructor(
    readonly code: SignInErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SignInError";
  }
}

export interface StartedSignIn {
  /** Goes in the flow cookie. */
  readonly flowToken: string;
  readonly authorizeUrl: string;
}

export interface FinishedSignIn {
  /** Goes in the session cookie. */
  readonly sessionToken: string;
  readonly returnTo: string;
  readonly identity: IdentityRecord;
}

export async function startSignIn(deps: SignInDeps, returnTo: string | null | undefined): Promise<StartedSignIn> {
  const now = deps.now();
  const flowToken = randomToken(32);
  const state = randomToken(32);
  const pkce = createPkcePair();
  await insertAuthFlow(
    deps.db,
    {
      id: hashToken(deps.secret, `flow:${flowToken}`),
      stateHash: hashToken(deps.secret, `state:${state}`),
      codeVerifier: pkce.verifier,
      returnTo: safeReturnTo(returnTo),
      expiresAt: new Date(now.getTime() + FLOW_TTL_MS),
    },
    now,
  );
  const authorizeUrl = buildAuthorizeUrl({
    clientId: deps.github.clientId,
    redirectUri: deps.github.redirectUri,
    state,
    codeChallenge: pkce.challenge,
  });
  return { flowToken, authorizeUrl };
}

export interface CallbackParams {
  readonly flowToken: string | undefined;
  readonly state: string | null;
  readonly code: string | null;
}

export async function finishSignIn(deps: SignInDeps, params: CallbackParams): Promise<FinishedSignIn> {
  if (!params.flowToken || params.flowToken.length > 128) throw new SignInError("flow_missing", "This sign-in was not started in this browser.");

  // The flow is deleted whatever happens next, so a callback can only ever be tried once.
  const flow = await consumeAuthFlow(deps.db, hashToken(deps.secret, `flow:${params.flowToken}`), deps.now());
  if (!flow) throw new SignInError("flow_expired", "This sign-in expired. Start again.");

  const state = params.state ?? "";
  if (state.length === 0 || state.length > MAX_STATE_LENGTH || !safeEqual(hashToken(deps.secret, `state:${state}`), flow.stateHash)) {
    throw new SignInError("state_mismatch", "This sign-in does not match the one started in this browser.");
  }
  if (!params.code || params.code.length > MAX_CODE_LENGTH) throw new SignInError("github_denied", "GitHub did not approve the sign-in.");

  const account = await verifyWithGithub(deps, params.code, flow.codeVerifier);
  const now = deps.now();
  const identity = await upsertVerifiedIdentity(
    deps.db,
    { provider: "github", providerUserId: account.id, login: account.login, avatarUrl: account.avatarUrl },
    now,
  );
  const sessionToken = await startSession(deps.db, deps.secret, identity.id, now);
  return { sessionToken, returnTo: flow.returnTo, identity };
}

async function verifyWithGithub(deps: SignInDeps, code: string, codeVerifier: string) {
  try {
    const accessToken = await exchangeCodeForToken(deps.fetch, {
      clientId: deps.github.clientId,
      clientSecret: deps.github.clientSecret,
      redirectUri: deps.github.redirectUri,
      code,
      codeVerifier,
    });
    // The token is used for this one read and then dropped.
    return await fetchAuthenticatedUser(deps.fetch, accessToken);
  } catch (error) {
    if (error instanceof GithubError && error.code === "denied") throw new SignInError("github_denied", "GitHub did not approve the sign-in.");
    if (error instanceof GithubError) throw new SignInError("github_unavailable", "GitHub could not be reached. Try again.");
    throw error;
  }
}
