import { Prisma, type Project } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { CreateProjectInput, ProjectDTO, UpdateProjectInput } from "./projects.types";

function toDTO(project: Project): ProjectDTO {
  return {
    id: project.id,
    name: project.name,
    ownerId: project.ownerId,
    createdAt: project.createdAt,
  };
}

export async function createProject(input: CreateProjectInput, ownerId: string): Promise<ProjectDTO> {
  const project = await prisma.project.create({ data: { ...input, ownerId } });
  return toDTO(project);
}

export async function getProject(id: string): Promise<ProjectDTO | null> {
  const project = await prisma.project.findUnique({ where: { id } });
  return project ? toDTO(project) : null;
}

export async function listProjectsByOwner(ownerId: string): Promise<ProjectDTO[]> {
  const projects = await prisma.project.findMany({
    where: { ownerId },
    orderBy: { createdAt: "desc" },
  });
  return projects.map(toDTO);
}

export async function updateProject(id: string, input: UpdateProjectInput): Promise<ProjectDTO | null> {
  try {
    const project = await prisma.project.update({ where: { id }, data: input });
    return toDTO(project);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return null;
    throw err;
  }
}

export async function deleteProject(id: string): Promise<boolean> {
  try {
    await prisma.project.delete({ where: { id } });
    return true;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return false;
    throw err;
  }
}
