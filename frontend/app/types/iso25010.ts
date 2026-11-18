// How a run maps onto the ISO/IEC 25010 quality model, as the backend sends it
// (backend/src/modules/scoring/quality-model/coverage.ts). A read-only view: no score depends on it.

export type IsoSignalState = "ASSESSED" | "FAILED_TO_EXTRACT" | "NOT_APPLICABLE";
export type IsoMappingStrength = "DIRECT" | "SUB_CHARACTERISTIC" | "PROXY" | "ECQS_ADDITION";
export type IsoAssessability = "IMPLEMENTED" | "PLANNED" | "OUT_OF_SCOPE";
export type IsoCharacteristicStatus = "ASSESSED" | "ASSESSED_PARTIALLY" | "NOT_APPLICABLE_TO_INPUT" | "NOT_MEASURED_THIS_RUN" | "PLANNED" | "NOT_ASSESSABLE_BY_METHOD";

export interface IsoCoverageSignal {
  name: string;
  strength: IsoMappingStrength;
  state: IsoSignalState;
  reason?: string;
  scored: boolean;
  scoredAs?: number;
  /** Could not be extracted, yet a stand-in value still fed the ECQS total. */
  standIn?: boolean;
  reproducible: boolean;
  rationale: string;
}

export interface IsoCoverageSub {
  id: string;
  name: string;
  name2023: string | null;
  assessability: IsoAssessability;
  assessabilityNote: string;
  assessed: boolean;
  /** False when the name was not confirmed against an openable source. */
  verified: boolean;
  signals: IsoCoverageSignal[];
}

export interface IsoCoverageCharacteristic {
  id: string;
  name: string;
  name2023: string | null;
  status: IsoCharacteristicStatus;
  assessedSubs: number;
  totalSubs: number;
  subs: IsoCoverageSub[];
}

export interface IsoCoverage {
  model: "ISO/IEC 25010";
  edition: string;
  mappingVersion: string;
  totals: { subCharacteristics: number; assessed: number; implemented: number; planned: number; outOfScope: number };
  characteristics: IsoCoverageCharacteristic[];
  dimensions: { dimension: string; characteristicId: string; subId: string | null; strength: IsoMappingStrength; note: string }[];
  notes: string[];
}
