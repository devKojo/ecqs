import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const count = vi.fn();
const createMany = vi.fn();
vi.mock("@infra/database/prisma", () => ({
  prisma: { analysisConfiguration: { findFirst: (a: unknown) => findFirst(a), count: (a: unknown) => count(a), createMany: (a: unknown) => createMany(a) } },
}));

import { getDefault } from "./weight-profiles.service";

const row = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  name: "Balanced Default",
  description: null,
  weights: { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 },
  isDefault: true,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

describe("getDefault statement count", () => {
  beforeEach(() => {
    findFirst.mockReset();
    count.mockReset();
    createMany.mockReset();
  });

  it("costs one statement when the user already has a default (no seeding count)", async () => {
    findFirst.mockResolvedValueOnce(row());
    const dto = await getDefault("u");
    expect(dto.id).toBe("p1");
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(count).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it("seeds a brand new user, then returns the seeded default", async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(row({ id: "seeded" }));
    count.mockResolvedValueOnce(0);
    const dto = await getDefault("u");
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(dto.id).toBe("seeded");
  });

  it("falls back to the oldest profile when the user has profiles but none is the default", async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(row({ id: "oldest", isDefault: false }));
    count.mockResolvedValueOnce(3);
    const dto = await getDefault("u");
    expect(createMany).not.toHaveBeenCalled();
    expect(dto.id).toBe("oldest");
  });

  it("throws not-found when the user has no profile at all after seeding", async () => {
    findFirst.mockResolvedValue(null);
    count.mockResolvedValueOnce(1);
    await expect(getDefault("u")).rejects.toThrow();
  });
});
