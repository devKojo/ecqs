import { Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { loginHandler, registerHandler } from "./auth.controller";

export const authRouter = Router();

// Overridable so automated suites that create many accounts from one IP (backend/e2e) can run repeatedly.
const envInt = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

const emailOf = (body: unknown): string => {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === "string" ? email.trim().toLowerCase() : "";
};

// Credential-guessing protection. Keyed by IP + target email so one attacker can't lock a victim out from
// everywhere, and only failed attempts count so normal use is never throttled.
const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: envInt("AUTH_LOGIN_LIMIT", 10),
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? "")}|${emailOf(req.body)}`,
  message: { error: "Too many sign-in attempts. Please wait a few minutes and try again.", code: "TooManyRequests" },
});

// Account-creation spam guard (the limit is per IP).
const registerLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: envInt("AUTH_REGISTER_LIMIT", 20),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many accounts created from this network. Please try again later.", code: "TooManyRequests" },
});

authRouter.post("/register", registerLimiter, registerHandler);
authRouter.post("/login", loginLimiter, loginHandler);
