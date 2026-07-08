import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/lib/models";

/** Team management — the org owner adds teammates and sets their roles. */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface TeamMember {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: string;
}

export async function listTeam(tenantId: string): Promise<TeamMember[]> {
  await connectToDatabase();
  const docs = await User.find({ orgId: oid(tenantId) })
    .sort({ createdAt: 1 })
    .lean();
  return docs.map((d) => ({
    id: d._id.toString(),
    email: d.email,
    name: d.name ?? d.email,
    role: d.role,
    createdAt: d.createdAt.toISOString(),
  }));
}

export async function addTeamMember(
  tenantId: string,
  input: { name?: string; email: string; password: string; role: string }
): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  await connectToDatabase();
  const email = input.email.toLowerCase().trim();
  if (await User.findOne({ email }).lean()) {
    return { ok: false, error: "An account with that email already exists." };
  }
  const passwordHash = await bcrypt.hash(input.password, 10);
  try {
    const u = await User.create({
      orgId: oid(tenantId),
      email,
      name: input.name?.trim() || email,
      passwordHash,
      role: input.role,
    });
    return { ok: true, userId: u._id.toString() };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      return { ok: false, error: "An account with that email already exists." };
    }
    throw err;
  }
}

/**
 * Change a teammate's role. Never touches an owner (can't demote an owner, and
 * an owner can't demote themselves into a lockout), and the target role is one
 * of the assignable non-owner roles (validated in the route).
 */
export async function setMemberRole(
  tenantId: string,
  userId: string,
  role: string
): Promise<boolean> {
  await connectToDatabase();
  const res = await User.updateOne(
    { _id: oid(userId), orgId: oid(tenantId), role: { $ne: "owner" } },
    { $set: { role } }
  );
  return res.modifiedCount > 0;
}
