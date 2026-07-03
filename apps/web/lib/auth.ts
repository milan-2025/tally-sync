import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/lib/models";
import { authConfig } from "@/lib/auth.config";

/**
 * Full Auth.js (NextAuth v5) instance — Node runtime only (it imports mongoose
 * + bcrypt). Used by API route handlers and server components. Middleware uses
 * the edge-safe authConfig instead.
 *
 * Phase 1 uses a Credentials provider with JWT sessions. Phase 2 can add the
 * MongoDB adapter + OAuth providers alongside this.
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const email = String(credentials?.email ?? "").toLowerCase().trim();
        const password = String(credentials?.password ?? "");
        if (!email || !password) return null;

        await connectToDatabase();
        const user = await User.findOne({ email }).lean();
        if (!user) return null;

        const ok = await bcrypt.compare(password, user.passwordHash);
        if (!ok) return null;

        return {
          id: user._id.toString(),
          email: user.email,
          name: user.name ?? user.email,
          orgId: user.orgId.toString(),
          role: user.role,
        };
      },
    }),
  ],
});
