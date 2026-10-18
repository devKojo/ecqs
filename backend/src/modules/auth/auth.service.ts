import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { User } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { AuthResultDTO, LoginInput, RegisterInput, TokenPayload, UserDTO } from "./auth.types";

const SALT_ROUNDS = 10;
const TOKEN_TTL = "1h";

export class EmailInUseError extends Error {
  constructor() {
    super("Email is already registered");
  }
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Invalid email or password");
  }
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not configured");
  return secret;
}

function toUserDTO(user: User): UserDTO {
  return { id: user.id, email: user.email, fullName: user.fullName, createdAt: user.createdAt };
}

function issueToken(user: User): string {
  const payload: TokenPayload = { sub: user.id, email: user.email };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: TOKEN_TTL });
}

// Emails are stored lower-cased, but accounts created before that was enforced may be mixed-case,
// so look up case-insensitively.
function findUserByEmail(email: string) {
  return prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
}

export async function register(input: RegisterInput): Promise<AuthResultDTO> {
  const existing = await findUserByEmail(input.email);
  if (existing) throw new EmailInUseError();

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  let user: User;
  try {
    user = await prisma.user.create({ data: { email: input.email, passwordHash, fullName: input.fullName } });
  } catch (err) {
    // Two simultaneous sign-ups for the same email both pass the check above; the unique index decides.
    if ((err as { code?: string }).code === "P2002") throw new EmailInUseError();
    throw err;
  }

  return { user: toUserDTO(user), token: issueToken(user) };
}

export async function login(input: LoginInput): Promise<AuthResultDTO> {
  const user = await findUserByEmail(input.email);
  if (!user) throw new InvalidCredentialsError();

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) throw new InvalidCredentialsError();

  return { user: toUserDTO(user), token: issueToken(user) };
}

export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, getJwtSecret()) as TokenPayload;
}
