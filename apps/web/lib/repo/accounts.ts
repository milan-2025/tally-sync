import bcrypt from "bcryptjs";
import { connectToDatabase } from "@/lib/mongodb";
import { Organization, User } from "@/lib/models";

/** Account creation — a new org and its owner user, created together. */

export type SignupResult =
  | { ok: true; orgId: string; userId: string }
  | { ok: false; error: "email_taken" };

export async function createOrgWithOwner(input: {
  orgName: string;
  email: string;
  password: string;
  name?: string;
}): Promise<SignupResult> {
  await connectToDatabase();
  const email = input.email.toLowerCase().trim();

  const existing = await User.findOne({ email }).lean();
  if (existing) return { ok: false, error: "email_taken" };

  const org = await Organization.create({ name: input.orgName.trim() });
  const passwordHash = await bcrypt.hash(input.password, 10);

  try {
    const user = await User.create({
      orgId: org._id,
      email,
      name: input.name?.trim() || email,
      passwordHash,
      role: "owner",
    });
    return { ok: true, orgId: org._id.toString(), userId: user._id.toString() };
  } catch (err) {
    // Roll back the org if the user insert raced another signup on the email.
    await Organization.deleteOne({ _id: org._id });
    if ((err as { code?: number }).code === 11000) {
      return { ok: false, error: "email_taken" };
    }
    throw err;
  }
}
