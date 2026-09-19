import { Prisma, type User } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { UpdateUserInput, UserDTO } from "./users.types";

export class EmailInUseError extends Error {
  constructor() {
    super("Email is already registered");
  }
}

function toDTO(user: User): UserDTO {
  return { id: user.id, email: user.email, createdAt: user.createdAt };
}

export async function getUser(id: string): Promise<UserDTO | null> {
  const user = await prisma.user.findUnique({ where: { id } });
  return user ? toDTO(user) : null;
}

export async function listUsers(): Promise<UserDTO[]> {
  const users = await prisma.user.findMany({ orderBy: { createdAt: "desc" } });
  return users.map(toDTO);
}

export async function updateUser(id: string, input: UpdateUserInput): Promise<UserDTO | null> {
  try {
    const user = await prisma.user.update({ where: { id }, data: input });
    return toDTO(user);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === "P2025") return null;
      if (err.code === "P2002") throw new EmailInUseError();
    }
    throw err;
  }
}

export async function deleteUser(id: string): Promise<boolean> {
  try {
    await prisma.user.delete({ where: { id } });
    return true;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return false;
    throw err;
  }
}
