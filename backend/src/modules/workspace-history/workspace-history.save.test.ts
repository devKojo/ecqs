import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn();
vi.mock("@infra/database/prisma", () => ({ prisma: { workspaceRun: { create: (args: unknown) => create(args) } } }));

import { saveWorkspaceRun } from "./workspace-history.service";

const source = { filename: "a.js", language: "javascript", code: "x" };

describe("saveWorkspaceRun denormalised columns", () => {
  beforeEach(() => {
    create.mockReset();
    create.mockResolvedValue({ id: "row-id" });
  });

  it("stores score and metricVersion for a static run, and uses the caller's id", async () => {
    await saveWorkspaceRun({ id: "11111111-1111-1111-1111-111111111111", kind: "static", userId: "u", sourceA: source, result: { ecqs: { score: 81.5, audit: { metricVersion: "1.2.0" } } } });
    expect(create.mock.calls[0]![0].data).toMatchObject({ id: "11111111-1111-1111-1111-111111111111", kind: "static", score: 81.5, metricVersion: "1.2.0" });
  });

  it("lets the database generate the id when none is given", async () => {
    await saveWorkspaceRun({ kind: "static", userId: "u", sourceA: source, result: { ecqs: { score: 50 } } });
    expect("id" in create.mock.calls[0]![0].data).toBe(false);
  });

  it("leaves score null for non-static runs even if the result carries an ecqs-like field", async () => {
    await saveWorkspaceRun({ kind: "compare", userId: "u", sourceA: source, result: { ecqs: { score: 99 } } });
    expect(create.mock.calls[0]![0].data.score).toBeNull();
  });

  it("leaves score and metricVersion null when the result has none, or a non-finite score", async () => {
    await saveWorkspaceRun({ kind: "static", userId: "u", sourceA: source, result: {} });
    expect(create.mock.calls[0]![0].data).toMatchObject({ score: null, metricVersion: null });
    await saveWorkspaceRun({ kind: "static", userId: "u", sourceA: source, result: { ecqs: { score: Number.NaN } } });
    expect(create.mock.calls[1]![0].data.score).toBeNull();
  });
});
