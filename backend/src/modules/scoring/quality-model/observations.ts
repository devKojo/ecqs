import { SIGNAL_MAPPINGS } from "./signal-map";
import type { SignalObservation } from "./coverage";

// Turns the facts of one Workspace run into signal observations for the coverage view. It uses the facts the score already
// used (which signals went into the derivation, which detectors had rules, what the dependency check did), so the states shown
// to a reader cannot disagree with the score.

export interface WorkspaceFacts {
  language: string;
  /** Signals that went into the ECQS derivation, with the 0-100 score each contributed. */
  derivationSignals: { name: string; normalised: number }[];
  /** ESLint has rules for this language (JavaScript and TypeScript only). */
  eslintApplied: boolean;
  detectorCoverage: { owaspPatterns: string; apiHazards: string; secrets: string };
  dependencyChecks: { status: "MEASURED" | "NOT_APPLICABLE" | "FAILED"; reason?: string };
  /** Extracted by the Workspace but not part of the ECQS total (they feed the separate PRI index). */
  extracted: string[];
  /** Static quality-attribute signals; null means the input gave nothing to evaluate (no markup, no I/O, no manifest). */
  attributes?: { accessibilityViolationCount: number | null; recoverabilityCoveragePercent: number | null; hardcodedEnvironmentCount: number; installabilityPinnedPercent: number | null };
}

const DETECTOR_OF: Record<string, keyof WorkspaceFacts["detectorCoverage"]> = {
  secretsFound: "secrets",
  owaspFindingsCount: "owaspPatterns",
  apiHazardPenalty: "apiHazards",
};
const DEPENDENCY_SIGNALS = new Set(["dependencyVulnCriticalCount", "dependencyVulnHighCount", "dependencyVulnMediumCount"]);
const DYNAMIC_SIGNALS = new Set(["wallTimeMs", "peakMemoryMb"]);
const ATTRIBUTE_SIGNALS: Record<string, { key: keyof NonNullable<WorkspaceFacts["attributes"]>; none: string }> = {
  accessibilityViolationCount: { key: "accessibilityViolationCount", none: "No web markup in this input" },
  recoverabilityCoveragePercent: { key: "recoverabilityCoveragePercent", none: "No file in this input does I/O" },
  hardcodedEnvironmentCount: { key: "hardcodedEnvironmentCount", none: "" },
  installabilityPinnedPercent: { key: "installabilityPinnedPercent", none: "No dependency manifest in this input" },
};
const ESLINT_SIGNALS = new Set(["eslintErrorDensity", "eslintWarningDensity"]);

export function workspaceObservations(facts: WorkspaceFacts): SignalObservation[] {
  const scored = new Map(facts.derivationSignals.map((s) => [s.name, s.normalised]));
  const extracted = new Set(facts.extracted);

  return SIGNAL_MAPPINGS.map((m): SignalObservation => {
    if (!m.availableIn.includes("workspace")) return { name: m.signal, state: "NOT_APPLICABLE", reason: "Repo Analysis only" };

    if (DYNAMIC_SIGNALS.has(m.signal)) return { name: m.signal, state: "NOT_APPLICABLE", reason: "Measured by Dynamic Analysis, which this static run does not execute" };

    const attr = ATTRIBUTE_SIGNALS[m.signal];
    if (attr && facts.attributes) {
      const value = facts.attributes[attr.key];
      return value === null ? { name: m.signal, state: "NOT_APPLICABLE", reason: attr.none } : { name: m.signal, state: "ASSESSED" };
    }

    if (ESLINT_SIGNALS.has(m.signal)) {
      // ESLint cannot lint other languages, yet its density is still handed to the score as zero findings (a clean 100). The
      // report says so: the signal could not be extracted and a stand-in value was used.
      return facts.eslintApplied
        ? { name: m.signal, state: "ASSESSED", scoredAs: scored.get(m.signal) }
        : { name: m.signal, state: "FAILED_TO_EXTRACT", reason: `ESLint has no rules for ${facts.language}`, scoredAs: scored.get(m.signal) };
    }

    const detector = DETECTOR_OF[m.signal];
    if (detector) {
      return facts.detectorCoverage[detector] === "UNSUPPORTED"
        ? { name: m.signal, state: "FAILED_TO_EXTRACT", reason: `No ${detector === "secrets" ? "secret-detection" : detector === "owaspPatterns" ? "OWASP" : "API-hazard"} rules for ${facts.language}` }
        : { name: m.signal, state: "ASSESSED", scoredAs: scored.get(m.signal) };
    }

    if (DEPENDENCY_SIGNALS.has(m.signal)) {
      const d = facts.dependencyChecks;
      if (d.status === "MEASURED") return { name: m.signal, state: "ASSESSED", scoredAs: scored.get(m.signal) };
      if (d.status === "FAILED") return { name: m.signal, state: "FAILED_TO_EXTRACT", reason: d.reason ?? "The vulnerability lookup failed" };
      return { name: m.signal, state: "NOT_APPLICABLE", reason: d.reason ?? "No dependency manifest in this input" };
    }

    if (scored.has(m.signal)) return { name: m.signal, state: "ASSESSED", scoredAs: scored.get(m.signal) };
    if (extracted.has(m.signal)) return { name: m.signal, state: "ASSESSED" };
    return { name: m.signal, state: "NOT_APPLICABLE", reason: "Not produced by the Workspace analysis" };
  });
}
