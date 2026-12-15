import { readFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { network } from "../config";

/**
 * Server settings from the environment (see `apps/web/.env.example`). Each getter checks only the
 * variables its feature needs, so a page that reads the database does not fail because a GitHub
 * setting is missing. Errors name the variable and never include its value.
 */

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

export interface GithubOAuthSettings {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
}

export interface EnvReader {
  appUrl(): URL;
  /** True when the site is served over https, so cookies can carry `Secure` and the `__Host-` prefix. */
  secureCookies(): boolean;
  githubOAuth(): GithubOAuthSettings;
  githubLookupToken(): string | undefined;
  sessionSecret(): string;
  databaseUrl(): string;
  rpcUrl(): string;
  approver(): Keypair;
  /** A demo lifetime for new gifts, from GIFT_LIFETIME_MINUTES. Undefined means the seven-day default. */
  giftLifetimeMs(): number | undefined;
}

type Source = Readonly<Record<string, string | undefined>>;
type ReadFile = (path: string) => string;

const MIN_SESSION_SECRET_LENGTH = 32;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Long enough to claim or pass well before the 90-second claim cutoff; at most the seven-day default. */
const MIN_GIFT_LIFETIME_MINUTES = 5;
const MAX_GIFT_LIFETIME_MINUTES = 7 * 24 * 60;
const MINUTE_MS = 60_000;

export function createEnvReader(source: Source, readFile: ReadFile = (path) => readFileSync(path, "utf8")): EnvReader {
  const optional = (name: string) => {
    const value = source[name]?.trim();
    return value ? value : undefined;
  };
  const required = (name: string) => {
    const value = optional(name);
    if (!value) throw new EnvError(`${name} is not set. Add it to apps/web/.env.local (see .env.example).`);
    return value;
  };

  const appUrl = () => {
    const raw = required("APP_URL");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new EnvError("APP_URL must be a full URL such as http://localhost:3000.");
    }
    const isOriginOnly = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
    if (!/^https?:$/.test(url.protocol) || !isOriginOnly) {
      throw new EnvError("APP_URL must be an http or https origin with no path, such as http://localhost:3000.");
    }
    // Session cookies are only marked Secure on https, so plain http is allowed for this computer alone.
    if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) {
      throw new EnvError("APP_URL must use https unless it points at this computer.");
    }
    return url;
  };

  return {
    appUrl,
    secureCookies: () => appUrl().protocol === "https:",
    githubOAuth: () => ({
      clientId: required("GITHUB_CLIENT_ID"),
      clientSecret: required("GITHUB_CLIENT_SECRET"),
      redirectUri: new URL("/api/oauth/github/callback", appUrl()).toString(),
    }),
    githubLookupToken: () => optional("GITHUB_TOKEN"),
    sessionSecret: () => {
      const secret = required("SESSION_SECRET");
      if (secret.length < MIN_SESSION_SECRET_LENGTH) {
        throw new EnvError(`SESSION_SECRET must be at least ${MIN_SESSION_SECRET_LENGTH} characters.`);
      }
      return secret;
    },
    databaseUrl: () => required("DATABASE_URL"),
    rpcUrl: () => {
      const raw = optional("SOLANA_RPC_URL") ?? network.rpcUrl;
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw new EnvError("SOLANA_RPC_URL must be a full URL.");
      }
      const allowed = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));
      if (!allowed) throw new EnvError("SOLANA_RPC_URL must use https unless it points at this computer.");
      return raw;
    },
    approver: () => readApprover(optional("APPROVER_SECRET_KEY"), optional("APPROVER_KEY_PATH"), readFile),
    giftLifetimeMs: () => {
      const raw = optional("GIFT_LIFETIME_MINUTES");
      if (raw === undefined) return undefined;
      const minutes = /^\d{1,6}$/.test(raw) ? Number(raw) : Number.NaN;
      if (!(minutes >= MIN_GIFT_LIFETIME_MINUTES && minutes <= MAX_GIFT_LIFETIME_MINUTES)) {
        throw new EnvError(`GIFT_LIFETIME_MINUTES must be a whole number of minutes from ${MIN_GIFT_LIFETIME_MINUTES} to ${MAX_GIFT_LIFETIME_MINUTES}.`);
      }
      return minutes * MINUTE_MS;
    },
  };
}

function readApprover(inline: string | undefined, path: string | undefined, readFile: ReadFile): Keypair {
  if (inline && path) throw new EnvError("Set only one of APPROVER_SECRET_KEY and APPROVER_KEY_PATH.");
  if (!inline && !path) throw new EnvError("APPROVER_SECRET_KEY (or APPROVER_KEY_PATH) is not set. The server needs the approver key to co-sign claims.");

  const label = inline ? "APPROVER_SECRET_KEY" : "APPROVER_KEY_PATH";
  let text: string;
  try {
    text = inline ?? readFile(path as string);
  } catch {
    throw new EnvError("APPROVER_KEY_PATH could not be read.");
  }

  let bytes: unknown;
  try {
    bytes = JSON.parse(text);
  } catch {
    throw new EnvError(`${label} must hold a JSON array of 64 numbers, like keys/approver.json.`);
  }
  const valid = Array.isArray(bytes) && bytes.length === 64 && bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255);
  if (!valid) throw new EnvError(`${label} must hold a JSON array of 64 numbers, like keys/approver.json.`);
  try {
    return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]));
  } catch {
    throw new EnvError(`${label} is not a valid Solana keypair.`);
  }
}

/** The settings for this process. */
export const env: EnvReader = createEnvReader(process.env);
