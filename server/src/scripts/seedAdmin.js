require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { z } = require("zod");
const { connectDatabase } = require("../config/db");
const User = require("../models/User");

async function seedAdmin() {
  const required = ["MONGODB_URI", "SEED_ADMIN_NAME", "SEED_ADMIN_EMAIL", "SEED_ADMIN_PASSWORD"];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  if (process.env.SEED_ADMIN_PASSWORD.length < 12) {
    throw new Error("SEED_ADMIN_PASSWORD must be at least 12 characters.");
  }
  const adminInput = z.object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().email().max(254),
    password: z.string().min(12).max(72)
  }).parse({
    name: process.env.SEED_ADMIN_NAME,
    email: process.env.SEED_ADMIN_EMAIL,
    password: process.env.SEED_ADMIN_PASSWORD
  });

  await connectDatabase(process.env.MONGODB_URI);
  const email = adminInput.email.toLowerCase();
  const existing = await User.findOne({ email });
  if (existing) throw new Error("An account with this email already exists; no changes were made.");

  const passwordHash = await bcrypt.hash(adminInput.password, 12);
  await User.create({
    name: adminInput.name,
    email,
    passwordHash,
    role: "admin"
  });
  console.log("Admin account created.");
}

seedAdmin()
  .catch((error) => {
    console.error("Admin seeding failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => mongoose.disconnect());
