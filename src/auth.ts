import NextAuth from "next-auth";
import { forbidden, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { roleFor, type Role } from "@/lib/roles";
import { factoryCookies } from "@/lib/auth-cookies";

type UserRow = typeof users.$inferSelect;


function parseGroups(profile: Record<string, unknown>): string[] {
  const value = profile.groups;
  return Array.isArray(value) ? (value as string[]) : [];
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  // iuk-suite sets its Auth.js cookies for the whole .iuk-ue.de domain under the default names.
  // Sharing those names makes the browser send the suite's session here ("no matching decryption
  // secret") and the login loops. Own names, host-only.
  cookies: factoryCookies(),
  providers: [
    {
      id: "pocket-id",
      name: "Pocket ID",
      type: "oidc",
      issuer: process.env.POCKET_ID_ISSUER,
      clientId: process.env.POCKET_ID_CLIENT_ID,
      clientSecret: process.env.POCKET_ID_CLIENT_SECRET,
      // Pocket ID needs `state`; Auth.js v5 defaults to PKCE only (-> invalid_state).
      checks: ["pkce", "state", "nonce"],
      authorization: { params: { scope: "openid profile email groups" } },
      profile(profile) {
        // Auth.js replaces this id with a random UUID; the real sub is restored in jwt().
        return {
          id: profile.sub,
          name: (profile.name ?? profile.preferred_username) as string | undefined,
          email: profile.email,
          image: profile.picture,
        };
      },
    },
  ],
  callbacks: {
    async jwt({ token, profile }) {
      // `profile` exists only at sign-in. Without this, every login gets a new random sub.
      if (profile && typeof profile.sub === "string" && profile.sub !== "") {
        const groups = parseGroups(profile as Record<string, unknown>);
        token.sub = profile.sub;
        token.groups = groups;
        const row = {
          email: String(profile.email ?? ""),
          name: String(profile.name ?? profile.preferred_username ?? profile.email ?? profile.sub),
          groups: JSON.stringify(groups),
          lastSeenAt: Date.now(),
        };
        getDb()
          .insert(users)
          .values({ id: profile.sub, ...row })
          .onConflictDoUpdate({ target: users.id, set: row })
          .run();
      }
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
});

/** Signed-in user with a role, else redirect (sign-in or /kein-zugriff). */
export async function requireUser(): Promise<{ user: UserRow; role: Role }> {
  const session = await auth();
  const sub = session?.user?.id;
  if (!sub) redirect("/anmelden");
  const user = getDb().select().from(users).where(eq(users.id, sub)).get();
  // Row missing (e.g. data dir reset): sign in again to recreate it.
  if (!user) redirect("/anmelden");
  const role = roleFor(JSON.parse(user.groups) as string[]);
  if (!role || user.blocked) redirect("/kein-zugriff");
  return { user, role };
}

export async function requireAdmin(): Promise<{ user: UserRow; role: "admin" }> {
  const { user, role } = await requireUser();
  if (role !== "admin") forbidden();
  return { user, role };
}
