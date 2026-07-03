import type { NextAuthConfig, DefaultSession } from "next-auth";

/**
 * Edge-safe Auth.js config. This file MUST NOT import anything that pulls in
 * Node-only modules (mongoose, bcrypt, etc.) — it's used by middleware.ts which
 * runs in the Edge runtime. The DB-backed Credentials provider lives in auth.ts
 * (Node runtime); here we only keep the JWT/session plumbing.
 */

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      orgId: string;
      role: string;
    } & DefaultSession["user"];
  }
  interface User {
    orgId?: string;
    role?: string;
  }
}

export const authConfig = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  // Real providers are injected in auth.ts (Node runtime). Middleware only needs
  // to read/verify the JWT, which requires no providers.
  providers: [],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.orgId = user.orgId;
        token.role = user.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub ?? "";
        session.user.orgId = (token.orgId as string) ?? "";
        session.user.role = (token.role as string) ?? "member";
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
