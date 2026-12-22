// Creates (or resets) a demo account so a fresh install can log in straight away.
// Safe to run more than once. Run from the repo root: npm run db:seed
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const DEMO = { email: "demo@ecqs.dev", password: "Demo!Pass123", fullName: "Demo User" };

const prisma = new PrismaClient();
try {
  const passwordHash = await bcrypt.hash(DEMO.password, 10);
  const user = await prisma.user.upsert({
    where: { email: DEMO.email },
    update: { passwordHash, fullName: DEMO.fullName },
    create: { email: DEMO.email, passwordHash, fullName: DEMO.fullName },
  });
  console.log(`Seeded demo account: ${user.email} / ${DEMO.password}`);
} finally {
  await prisma.$disconnect();
}
