import type { Viewer } from "@/lib/auth/session";

/** Sign-in link for a path on this site. Starting sign-in is a full page load, never a prefetch. */
export function signInHref(returnTo: string): string {
  return `/api/oauth/github/start?returnTo=${encodeURIComponent(returnTo)}`;
}

export function SignInButton({ returnTo, label = "Sign in with GitHub" }: { returnTo: string; label?: string }) {
  return (
    <a href={signInHref(returnTo)} className="inline-flex w-fit items-center rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background">
      {label}
    </a>
  );
}

export function SignOutButton({ label = "Sign out" }: { label?: string }) {
  return (
    <form method="post" action="/api/session/signout">
      <button type="submit" className="text-sm underline underline-offset-4">
        {label}
      </button>
    </form>
  );
}

/** Who is signed in, with a way to sign out, or a sign-in button. */
export function SignInStatus({ viewer, returnTo }: { viewer: Viewer | null; returnTo: string }) {
  if (!viewer) return <SignInButton returnTo={returnTo} />;
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span>
        Signed in as <strong>@{viewer.login}</strong>
      </span>
      <SignOutButton />
    </div>
  );
}
