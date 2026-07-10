/**
 * Seeds a dev org + login user for the standalone app.
 *
 * Run:  npm run seed -w apps/web
 * Idempotent: safe to run repeatedly.
 */
import { config } from "dotenv";
import { resolve } from "path";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";

config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

import { connectToDatabase } from "../lib/mongodb";
import { Organization, User } from "../lib/models";

async function main() {
  const orgName = process.env.DEV_ORG_NAME || "Dev Company";
  const email = (process.env.DEV_USER_EMAIL || "owner@dev.local").toLowerCase();
  const password = process.env.DEV_USER_PASSWORD || "password123";

  await connectToDatabase();

  // 1. Organization
  let org = await Organization.findOne({ name: orgName });
  if (!org) {
    org = await Organization.create({ name: orgName });
    console.log(`✓ created org "${orgName}" (${org._id})`);
  } else {
    console.log(`• org "${orgName}" already exists (${org._id})`);
  }

  // 2. User
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.findOneAndUpdate(
    { email },
    {
      $set: { orgId: org._id, passwordHash, role: "owner", name: "Owner" },
      $setOnInsert: { email },
    },
    { upsert: true, new: true }
  );
  console.log(`✓ user ${email} ready (${user._id})`);

  console.log("\nSeed complete. Log in with:");
  console.log(`  email:    ${email}`);
  console.log(`  password: ${password}`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
