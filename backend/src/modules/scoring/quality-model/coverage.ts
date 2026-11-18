import { ISO_25010_2011, ISO_25010_EDITION, ISO_25010_TOTAL_SUBS, MODEL_NOTES, type Assessability } from "./iso25010-model";
import { DIMENSION_MAPPINGS, ISO_MAPPING_VERSION, SIGNAL_MAPPINGS, type MappingStrength } from "./signal-map";

// Coverage of the ISO/IEC 25010 model for one analysis run: for every characteristic and sub-characteristic, which signals are
// evidence for it, what happened to each signal in this run, and what ECQS can and cannot assess at all.
//
// This is a read-only view. It never changes a score; it reports what the run observed.

// What happened to a signal in this run.
//   ASSESSED            extracted and measured
//   FAILED_TO_EXTRACT   tried, or would have to try, and could not (no rules for the language, a failed lookup)
//   NOT_APPLICABLE      nothing to evaluate (no manifest) or the analysis path does not produce it
export type SignalState = "ASSESSED" | "FAILED_TO_EXTRACT" | "NOT_APPLICABLE";

export interface SignalObservation {
  name: string;
  state: SignalState;
  reason?: string;
  /** The score the signal contributed to the ECQS total, 0-100, when it did. */
  scoredAs?: number;
}

export interface CoverageSignal {
  name: string;
  strength: MappingStrength;
  state: SignalState;
  reason?: string;
  /** In the ECQS total in this run. */
  scored: boolean;
  scoredAs?: number;
  /** Counted although it could not be extracted: the score used a stand-in value. */
  standIn?: boolean;
  reproducible: boolean;
  rationale: string;
}

export interface CoverageSub {
  id: string;
  name: string;
  name2023: string | null;
  assessability: Assessability;
  assessabilityNote: string;
  /** At least one mapped signal was measured in this run. */
  assessed: boolean;
  verified: boolean;
  signals: CoverageSignal[];
}

export type CharacteristicStatus = "ASSESSED" | "ASSESSED_PARTIALLY" | "NOT_APPLICABLE_TO_INPUT" | "NOT_MEASURED_THIS_RUN" | "PLANNED" | "NOT_ASSESSABLE_BY_METHOD";

export interface CoverageCharacteristic {
  id: string;
  name: string;
  name2023: string | null;
  status: CharacteristicStatus;
  assessedSubs: number;
  totalSubs: number;
  subs: CoverageSub[];
}

export interface IsoCoverage {
  model: "ISO/IEC 25010";
  edition: typeof ISO_25010_EDITION;
  mappingVersion: string;
  totals: { subCharacteristics: number; assessed: number; implemented: number; planned: number; outOfScope: number };
  characteristics: CoverageCharacteristic[];
  dimensions: { dimension: string; characteristicId: string; subId: string | null; strength: MappingStrength; note: string }[];
  notes: string[];
}

export function computeCoverage(observations: SignalObservation[]): IsoCoverage {
  const seen = new Map(observations.map((o) => [o.name, o]));

  const characteristics: CoverageCharacteristic[] = ISO_25010_2011.map((c) => {
    const subs: CoverageSub[] = c.subs.map((s) => {
      const signals: CoverageSignal[] = SIGNAL_MAPPINGS.filter((m) => m.subId === s.id && m.availableIn.includes("workspace")).map((m) => {
        const obs = seen.get(m.signal);
        const state: SignalState = obs?.state ?? "NOT_APPLICABLE";
        const scored = m.scored && obs?.scoredAs !== undefined;
        return {
          name: m.signal,
          strength: m.strength,
          state,
          ...(obs?.reason ? { reason: obs.reason } : !obs ? { reason: "Not produced by this analysis" } : {}),
          scored,
          ...(scored ? { scoredAs: obs!.scoredAs } : {}),
          // A signal that could not be extracted but still fed the score used a stand-in value, and the report must say so.
          ...(state === "FAILED_TO_EXTRACT" && scored ? { standIn: true } : {}),
          reproducible: m.reproducible,
          rationale: m.rationale,
        };
      });
      return {
        id: s.id,
        name: s.name,
        name2023: s.name2023,
        assessability: s.assessability,
        assessabilityNote: s.assessabilityNote,
        assessed: signals.some((x) => x.state === "ASSESSED"),
        verified: s.source !== null,
        signals,
      };
    });

    const assessedSubs = subs.filter((s) => s.assessed).length;
    const implemented = subs.filter((s) => s.assessability === "IMPLEMENTED").length;
    const planned = subs.filter((s) => s.assessability === "PLANNED").length;
    // A sub-characteristic ECQS looked at (it has a signal that was not "nothing to evaluate") must have been measured for the
    // characteristic to count as assessed; otherwise it is assessed in part.
    const attempted = subs.filter((s) => s.signals.some((x) => x.state !== "NOT_APPLICABLE"));
    const inapplicable =
      implemented > 0 && attempted.length === 0 && subs.some((s) => s.signals.length > 0) && subs.every((s) => s.signals.every((x) => seen.has(x.name)));
    const status: CharacteristicStatus =
      assessedSubs > 0
        ? attempted.every((s) => s.assessed)
          ? "ASSESSED"
          : "ASSESSED_PARTIALLY"
        : inapplicable
          ? "NOT_APPLICABLE_TO_INPUT"
          : implemented > 0
            ? "NOT_MEASURED_THIS_RUN"
            : planned > 0
              ? "PLANNED"
              : "NOT_ASSESSABLE_BY_METHOD";
    return { id: c.id, name: c.name, name2023: c.name2023, status, assessedSubs, totalSubs: subs.length, subs };
  });

  const allSubs = characteristics.flatMap((c) => c.subs);
  return {
    model: "ISO/IEC 25010",
    edition: ISO_25010_EDITION,
    mappingVersion: ISO_MAPPING_VERSION,
    totals: {
      subCharacteristics: ISO_25010_TOTAL_SUBS,
      assessed: allSubs.filter((s) => s.assessed).length,
      implemented: allSubs.filter((s) => s.assessability === "IMPLEMENTED").length,
      planned: allSubs.filter((s) => s.assessability === "PLANNED").length,
      outOfScope: allSubs.filter((s) => s.assessability === "OUT_OF_SCOPE").length,
    },
    characteristics,
    dimensions: DIMENSION_MAPPINGS.map((d) => ({ dimension: d.dimension, characteristicId: d.characteristicId, subId: d.subId, strength: d.strength, note: d.note })),
    notes: [...MODEL_NOTES],
  };
}
