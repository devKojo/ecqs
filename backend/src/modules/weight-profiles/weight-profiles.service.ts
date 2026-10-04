import type { Prisma } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { CreateWeightProfileInput, UpdateWeightProfileInput, WeightMap, WeightProfileDTO } from "./weight-profiles.types";

export class WeightProfileNotFoundError extends Error {
  constructor() {
    super("Weight profile not found");
  }
}

// The 5 named weight profiles from CodeLens_Technical_Specification.md §10.3.
const SEED_PROFILES: { name: string; description: string; weights: WeightMap; isDefault: boolean }[] = [
  {
    name: "Balanced Default",
    description: "The official ECQS weights (spec §10.2) — used when no other profile is specified.",
    weights: { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 },
    isDefault: true,
  },
  {
    name: "Security-Critical",
    description: "Suited for fintech, healthcare, government.",
    weights: { ms: 0.2, ais: 0.25, ss: 0.35, ts: 0.1, ds: 0.05, ps: 0.05 },
    isDefault: false,
  },
  {
    name: "Legacy Modernisation",
    description: "Suited for teams actively reducing technical debt.",
    weights: { ms: 0.35, ais: 0.3, ss: 0.1, ts: 0.2, ds: 0.05, ps: 0 },
    isDefault: false,
  },
  {
    name: "Startup Velocity",
    description: "Suited for early-stage products, rapid iteration.",
    weights: { ms: 0.2, ais: 0.15, ss: 0.25, ts: 0.3, ds: 0.05, ps: 0.05 },
    isDefault: false,
  },
  {
    name: "Research Default",
    description: "Suited for benchmarking studies, academic research.",
    weights: { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 },
    isDefault: false,
  },
];

function toDto(row: { id: string; name: string; description: string | null; weights: Prisma.JsonValue; isDefault: boolean; createdAt: Date }): WeightProfileDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    weights: row.weights as unknown as WeightMap,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
  };
}

async function ensureSeeded(): Promise<void> {
  const count = await prisma.analysisConfiguration.count();
  if (count > 0) return;
  await prisma.analysisConfiguration.createMany({
    data: SEED_PROFILES.map((p) => ({ name: p.name, description: p.description, weights: p.weights as Prisma.InputJsonValue, isDefault: p.isDefault })),
  });
}

export async function list(): Promise<WeightProfileDTO[]> {
  await ensureSeeded();
  // The seed profiles are inserted in one createMany and share a createdAt, so
  // the id tie-breaker keeps their order stable (e.g. after setting a default).
  const rows = await prisma.analysisConfiguration.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map(toDto);
}

export async function get(id: string): Promise<WeightProfileDTO> {
  const row = await prisma.analysisConfiguration.findUnique({ where: { id } });
  if (!row) throw new WeightProfileNotFoundError();
  return toDto(row);
}

export async function getDefault(): Promise<WeightProfileDTO> {
  await ensureSeeded();
  const row = await prisma.analysisConfiguration.findFirst({ where: { isDefault: true } });
  if (row) return toDto(row);
  const first = await prisma.analysisConfiguration.findFirst({ orderBy: { createdAt: "asc" } });
  if (!first) throw new WeightProfileNotFoundError();
  return toDto(first);
}

export async function resolveWeights(weightProfileId?: string): Promise<WeightMap> {
  const profile = weightProfileId ? await get(weightProfileId) : await getDefault();
  return profile.weights;
}

export async function create(input: CreateWeightProfileInput): Promise<WeightProfileDTO> {
  const row = await prisma.analysisConfiguration.create({
    data: { name: input.name, description: input.description ?? null, weights: input.weights as Prisma.InputJsonValue, isDefault: false },
  });
  return toDto(row);
}

export async function update(id: string, input: UpdateWeightProfileInput): Promise<WeightProfileDTO> {
  const existing = await prisma.analysisConfiguration.findUnique({ where: { id } });
  if (!existing) throw new WeightProfileNotFoundError();

  const row = await prisma.analysisConfiguration.update({
    where: { id },
    data: {
      name: input.name ?? undefined,
      description: input.description ?? undefined,
      weights: input.weights ? (input.weights as Prisma.InputJsonValue) : undefined,
    },
  });
  return toDto(row);
}

export class DefaultProfileDeletionError extends Error {
  constructor() {
    super("The default weight profile can't be deleted - set another profile as the default first");
  }
}

// Makes one profile the default (the one used when no profile is specified),
// clearing the flag on every other profile so there is only ever one.
export async function setDefault(id: string): Promise<WeightProfileDTO> {
  const existing = await prisma.analysisConfiguration.findUnique({ where: { id } });
  if (!existing) throw new WeightProfileNotFoundError();

  const [, row] = await prisma.$transaction([
    prisma.analysisConfiguration.updateMany({ where: { isDefault: true, NOT: { id } }, data: { isDefault: false } }),
    prisma.analysisConfiguration.update({ where: { id }, data: { isDefault: true } }),
  ]);
  return toDto(row);
}

export async function remove(id: string): Promise<void> {
  const existing = await prisma.analysisConfiguration.findUnique({ where: { id } });
  if (!existing) throw new WeightProfileNotFoundError();
  if (existing.isDefault) throw new DefaultProfileDeletionError();
  await prisma.analysisConfiguration.delete({ where: { id } });
}
