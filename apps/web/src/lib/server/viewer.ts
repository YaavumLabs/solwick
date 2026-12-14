import "server-only";
import { cookies } from "next/headers";
import { sessionCookieName } from "../auth/cookies";
import { readSession, type Viewer } from "../auth/session";
import { getDatabase } from "./deps";
import { env } from "./env";

/** The signed-in viewer for this request, checked against the database on every call. */
export async function currentViewer(): Promise<Viewer | null> {
  const token = (await cookies()).get(sessionCookieName(env.secureCookies()))?.value;
  if (!token) return null;
  return readSession(getDatabase(), env.sessionSecret(), token, new Date());
}
