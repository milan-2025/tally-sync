/**
 * Seeds the Phase 1 dev org, dev login user, and a device row whose token hash
 * matches INGEST_DEV_TOKEN — so the connector's static token authenticates.
 *
 * Run:  npm run seed -w apps/web
 * Idempotent: safe to run repeatedly.
 */
import { config } from "dotenv";
import { resolve } from "path";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";

config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

import { connectToDatabase } from "../lib/mongodb";
import { Organization, User, Device } from "../lib/models";

function hashToken(raw: string) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

async function main() {
  const orgName = process.env.DEV_ORG_NAME || "Dev Company";
  const email = (process.env.DEV_USER_EMAIL || "owner@dev.local").toLowerCase();
  const password = process.env.DEV_USER_PASSWORD || "password123";
  const ingestToken = process.env.INGEST_DEV_TOKEN;

  if (!ingestToken) {
    throw new Error("INGEST_DEV_TOKEN missing — set it in apps/web/.env.local");
  }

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

  // 3. Device row for the connector's static dev token
  const device = await Device.findOneAndUpdate(
    { deviceTokenHash: hashToken(ingestToken) },
    {
      $set: {
        orgId: org._id,
        deviceTokenHash: hashToken(ingestToken),
        label: "Dev Connector",
        revokedAt: null,
      },
    },
    { upsert: true, new: true }
  );
  console.log(`✓ dev connector device ready (${device._id})`);

  console.log("\nSeed complete. Log in with:");
  console.log(`  email:    ${email}`);
  console.log(`  password: ${password}`);
  console.log(`\nTenant (org) id for the connector .env:  ${org._id}`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
