/**
 * GitHub sign-in and profile lookups, written for this repo with no auth library.
 *
 * Accounts are matched on GitHub's numeric account ID. A login (username) can change hands, so it is
 * only ever shown, never compared. The access token from sign-in is used once to read the account and
 * then dropped: it is never stored.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface GithubAccount {
  /** The stable numeric account ID, as a decimal string. */
  readonly id: string;
  /** The current login. Display only. */
  readonly login: string;
  readonly type: string;
  /** Only URLs on GitHub's avatar host are kept. */
  readonly avatarUrl: string | null;
}

export type GithubErrorCode = "denied" | "rate_limited" | "unavailable" | "invalid_response";

export class GithubError extends Error {
  constructor(
    readonly code: GithubErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "GithubError";
  }
}

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const API = "https://api.github.com";
const AVATAR_PREFIX = "https://avatars.githubusercontent.com/";
const TIMEOUT_MS = 8_000;
const USER_AGENT = "meme-drops-devnet";

/** GitHub's login rules: 1 to 39 letters, digits or single inner hyphens. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
/** First path segments on github.com that are pages, not accounts. */
const RESERVED = new Set(["settings", "orgs", "login", "logout", "about", "pricing", "features", "marketplace", "explore", "topics", "sponsors", "notifications", "new", "organizations", "enterprise", "apps", "search"]);

/** Reads a login from "octocat", "@octocat" or a github.com profile URL. Null if it is none of those. */
export function parseGithubHandle(input: string): string | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 200) return null;

  const candidate = /^(https?:\/\/)?(www\.)?github\.com\//i.test(text) ? profileLogin(text) : text.replace(/^@/, "");
  if (candidate === null || !LOGIN.test(candidate) || RESERVED.has(candidate.toLowerCase())) return null;
  return candidate;
}

function profileLogin(text: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;
    const segments = url.pathname.split("/").filter(Boolean);
    return segments.length === 1 ? segments[0] : null;
  } catch {
    return null;
  }
}

export function buildAuthorizeUrl(params: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  // No scopes: sign-in only needs the public account ID.
  url.searchParams.set("scope", "");
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "true");
  // Lets someone with two GitHub accounts pick which one proves the gift is theirs.
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export async function exchangeCodeForToken(
  fetchFn: FetchLike,
  params: { clientId: string; clientSecret: string; code: string; redirectUri: string; codeVerifier: string },
): Promise<string> {
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });
  const response = await request(fetchFn, TOKEN_URL, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!response.ok) throw statusError(response);

  const data = await readJson(response);
  if (typeof data.access_token === "string" && data.access_token.length > 0) return data.access_token;
  // GitHub answers a bad or reused code with 200 and an error field. Its description is generic, but
  // only the error code is reported so nothing from the request is echoed.
  if (typeof data.error === "string") throw new GithubError("denied", `GitHub refused the sign-in (${sanitize(data.error)}).`);
  throw new GithubError("invalid_response", "GitHub did not return an access token.");
}

export async function fetchAuthenticatedUser(fetchFn: FetchLike, accessToken: string): Promise<GithubAccount> {
  const response = await request(fetchFn, `${API}/user`, { headers: apiHeaders(accessToken) });
  if (!response.ok) throw statusError(response);
  return toAccount(await readJson(response));
}

/** Resolves a login to its account. Null if no such account exists. */
export async function lookupGithubUser(fetchFn: FetchLike, login: string, token?: string): Promise<GithubAccount | null> {
  if (!LOGIN.test(login)) throw new RangeError("That is not a valid GitHub login.");
  const response = await request(fetchFn, `${API}/users/${encodeURIComponent(login)}`, { headers: apiHeaders(token) });
  if (response.status === 404) return null;
  if (!response.ok) throw statusError(response);
  return toAccount(await readJson(response));
}

function apiHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": USER_AGENT,
  };
  if (token) headers.authorization = `Bearer ${token}`;
  return headers;
}

async function request(fetchFn: FetchLike, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error", cache: "no-store" });
  } catch {
    throw new GithubError("unavailable", "GitHub could not be reached.");
  }
}

function statusError(response: Response): GithubError {
  if (response.status === 401) return new GithubError("denied", "GitHub did not accept the sign-in.");
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    return new GithubError("rate_limited", "GitHub is limiting requests. Try again in a minute.");
  }
  if (response.status === 403) return new GithubError("denied", "GitHub refused the request.");
  return new GithubError("unavailable", `GitHub answered with status ${response.status}.`);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await response.json();
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    // Falls through to the error below.
  }
  throw new GithubError("invalid_response", "GitHub sent a response that could not be read.");
}

function toAccount(data: Record<string, unknown>): GithubAccount {
  const { id, login, type } = data;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    throw new GithubError("invalid_response", "GitHub did not return a valid account ID.");
  }
  if (typeof login !== "string" || !LOGIN.test(login)) {
    throw new GithubError("invalid_response", "GitHub did not return a valid login.");
  }
  const avatar = typeof data.avatar_url === "string" && data.avatar_url.startsWith(AVATAR_PREFIX) ? data.avatar_url : null;
  return { id: String(id), login, type: typeof type === "string" ? type : "User", avatarUrl: avatar };
}

function sanitize(value: string): string {
  return value.replace(/[^a-z_]/gi, "").slice(0, 40);
}
