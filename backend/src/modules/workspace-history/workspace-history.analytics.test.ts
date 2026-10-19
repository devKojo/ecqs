import { describe, expect, it } from "vitest";
import { summarizeWorkspaceRuns, type RunScoreRow } from "./workspace-history.service";

const NOW = new Date("2026-10-07T12:00:00.000Z");
const run = (id: string, kind: string, iso: string, score: number | null = null): RunScoreRow => ({ id, kind, createdAt: new Date(iso), score });

describe("summarizeWorkspaceRuns", () => {
  it("returns an empty, zero-filled summary when there are no runs", () => {
    const summary = summarizeWorkspaceRuns([], NOW);
    expect(summary).toMatchObject({
      totalRuns: 0,
      scored: 0,
      avgScore: null,
      bestScore: null,
      latestScore: null,
      previousScore: null,
      bestRunId: null,
      latestRunId: null,
      previousRunId: null,
      trend: [],
    });
    expect(summary.byKind).toEqual({ static: 0, dynamic: 0, compare: 0, refactor: 0 });
    expect(summary.activity).toHaveLength(14);
    expect(summary.activity.at(-1)).toEqual({ date: "2026-10-07", count: 0 });
    expect(summary.activity[0]?.date).toBe("2026-09-24");
  });

  it("counts every run (not a capped page) and splits them by kind", () => {
    const rows = Array.from({ length: 120 }, (_, i) => run(`s${i}`, "static", "2026-10-06T10:00:00.000Z", 50));
    rows.push(run("d1", "dynamic", "2026-10-06T11:00:00.000Z"), run("c1", "compare", "2026-10-07T09:00:00.000Z"));
    const summary = summarizeWorkspaceRuns(rows, NOW);
    expect(summary.totalRuns).toBe(122);
    expect(summary.byKind).toEqual({ static: 120, dynamic: 1, compare: 1, refactor: 0 });
  });

  it("averages scored runs and orders the trend oldest-first, regardless of input order", () => {
    const summary = summarizeWorkspaceRuns(
      [
        run("new", "static", "2026-10-07T10:00:00.000Z", 90),
        run("old", "static", "2026-10-05T10:00:00.000Z", 60),
        run("mid", "static", "2026-10-06T10:00:00.000Z", 75),
        run("none", "dynamic", "2026-10-06T12:00:00.000Z"),
      ],
      NOW
    );
    expect(summary.scored).toBe(3);
    expect(summary.avgScore).toBeCloseTo(75);
    expect(summary.bestScore).toBe(90);
    expect(summary.latestScore).toBe(90);
    expect(summary.previousScore).toBe(75);
    expect(summary.trend.map((p) => p.id)).toEqual(["old", "mid", "new"]);
  });

  it("reports which runs produced the best, latest and previous scores", () => {
    const summary = summarizeWorkspaceRuns(
      [
        run("first", "static", "2026-10-04T10:00:00.000Z", 95),
        run("middle", "static", "2026-10-05T10:00:00.000Z", 60),
        run("last", "static", "2026-10-06T10:00:00.000Z", 70),
        run("unscored", "dynamic", "2026-10-07T10:00:00.000Z"),
      ],
      NOW
    );
    expect(summary.bestRunId).toBe("first");
    expect(summary.latestRunId).toBe("last"); // the newest *scored* run, not the newest run
    expect(summary.previousRunId).toBe("middle");
  });

  it("links the most recent run when several share the best score", () => {
    const summary = summarizeWorkspaceRuns(
      [run("a", "static", "2026-10-04T10:00:00.000Z", 88), run("b", "static", "2026-10-05T10:00:00.000Z", 88), run("c", "static", "2026-10-06T10:00:00.000Z", 70)],
      NOW
    );
    expect(summary.bestScore).toBe(88);
    expect(summary.bestRunId).toBe("b");
  });

  it("has a latest run but no previous run when only one run is scored", () => {
    const summary = summarizeWorkspaceRuns([run("only", "static", "2026-10-06T10:00:00.000Z", 80)], NOW);
    expect(summary).toMatchObject({ bestRunId: "only", latestRunId: "only", previousRunId: null });
  });

  it("keeps only the 30 most recent scored runs in the trend", () => {
    const rows = Array.from({ length: 45 }, (_, i) => run(`r${i}`, "static", new Date(Date.UTC(2026, 8, 1, 0, i)).toISOString(), i));
    const summary = summarizeWorkspaceRuns(rows, NOW);
    expect(summary.trend).toHaveLength(30);
    expect(summary.trend[0]?.id).toBe("r15");
    expect(summary.trend.at(-1)?.id).toBe("r44");
    expect(summary.scored).toBe(45);
  });

  it("buckets activity by UTC day and ignores runs older than the window", () => {
    const summary = summarizeWorkspaceRuns(
      [
        run("a", "static", "2026-10-07T01:00:00.000Z", 1),
        run("b", "static", "2026-10-07T23:00:00.000Z", 1),
        run("c", "static", "2026-10-05T10:00:00.000Z", 1),
        run("old", "static", "2026-08-01T10:00:00.000Z", 1),
      ],
      NOW
    );
    expect(summary.activity.find((d) => d.date === "2026-10-07")?.count).toBe(2);
    expect(summary.activity.find((d) => d.date === "2026-10-05")?.count).toBe(1);
    expect(summary.activity.reduce((sum, d) => sum + d.count, 0)).toBe(3);
  });
});
