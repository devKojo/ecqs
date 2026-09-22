import jwt from "jsonwebtoken";

// Shared by every module's route tests that now require a valid bearer
// token (requireAuth is wired in) - signs with whatever JWT_SECRET the
// test file has set (matching auth.middleware.test.ts's existing pattern),
// so callers don't each hand-roll jwt.sign.
//
// Call this from inside beforeAll/it, never at module top-level: importing
// @infra/database/prisma (transitively, via most services) loads the real
// .env at module-collection time, which runs before any beforeAll hook -
// a top-level call would sign with the real JWT_SECRET and then fail to
// verify once a test's beforeAll overrides it to a test value.
export function authHeaderFor(userId: string, email = "user@example.com"): string {
  const secret = process.env.JWT_SECRET ?? "test-secret";
  const token = jwt.sign({ sub: userId, email }, secret);
  return `Bearer ${token}`;
}
