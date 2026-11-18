// The ISO/IEC 25010 product quality model as data (the edition is a parameter of the data, not hard-coded in the UI).
//
// What this is: the standard's structure (characteristics and sub-characteristics). 25010 defines no formulas and no
// thresholds; measures live in ISO/IEC 25023 and the evaluation process in 25040. This file therefore holds names and
// structure only. It deliberately holds NO definitions text, because the standard is paywalled and none could be checked.
//
// Verification status (kept honest on purpose): `source` names the public page that listed each 2011 sub-characteristic when
// the model was written. A null source means the name comes from background knowledge and has NOT been confirmed against an
// openable source. Someone with the purchased text should check those and set the source (or correct the name). The 2023
// mapping (`name2023`) is not verified at all, except where noted in MODEL_NOTES.

export type ModelSource = "wikipedia-iso25010-2011" | "iso25000-2023-page" | null;

// How well ECQS can assess a sub-characteristic from source code, a repository or the sandbox. This is ECQS's own judgement,
// not something the standard defines.
//   IMPLEMENTED: at least one ECQS signal is evidence for it today (always a proxy, see signal-map.ts).
//   PLANNED: reachable with measurement ECQS does not have yet.
//   OUT_OF_SCOPE: needs requirements, a user interface, users or a running environment that source analysis cannot see.
export type Assessability = "IMPLEMENTED" | "PLANNED" | "OUT_OF_SCOPE";

export interface SubCharacteristic {
  id: string;
  name: string;
  /** The 2023 name where it differs (or "-" when the 2023 edition has no counterpart); null when unchanged. */
  name2023: string | null;
  assessability: Assessability;
  assessabilityNote: string;
  source: ModelSource;
}

export interface Characteristic {
  id: string;
  name: string;
  name2023: string | null;
  subs: SubCharacteristic[];
}

const W = "wikipedia-iso25010-2011" as const;
const I = "iso25000-2023-page" as const;

export const ISO_25010_2011: readonly Characteristic[] = [
  {
    id: "functional-suitability",
    name: "Functional suitability",
    name2023: null,
    subs: [
      { id: "functional-suitability.completeness", name: "Functional completeness", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs the requirements the code is meant to satisfy", source: W },
      { id: "functional-suitability.correctness", name: "Functional correctness", name2023: null, assessability: "PLANNED", assessabilityNote: "Possible only with user-supplied tests that encode expected results", source: W },
      { id: "functional-suitability.appropriateness", name: "Functional appropriateness", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs the users' tasks and objectives", source: W },
    ],
  },
  {
    id: "performance-efficiency",
    name: "Performance efficiency",
    name2023: null,
    subs: [
      { id: "performance-efficiency.time-behaviour", name: "Time behaviour", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Sandbox wall-clock probe from Dynamic Analysis; a proxy at snippet scale, not production load", source: I },
      { id: "performance-efficiency.resource-utilization", name: "Resource utilization", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Sandbox CPU and memory probe from Dynamic Analysis; a proxy at snippet scale", source: I },
      { id: "performance-efficiency.capacity", name: "Capacity", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs load testing against stated limits", source: W },
    ],
  },
  {
    id: "compatibility",
    name: "Compatibility",
    name2023: null,
    subs: [
      { id: "compatibility.co-existence", name: "Co-existence", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs a shared runtime environment", source: W },
      { id: "compatibility.interoperability", name: "Interoperability", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs the other systems it exchanges information with", source: W },
    ],
  },
  {
    id: "usability",
    name: "Usability",
    name2023: "Interaction capability",
    subs: [
      { id: "usability.appropriateness-recognizability", name: "Appropriateness recognizability", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs users and a user interface", source: W },
      { id: "usability.learnability", name: "Learnability", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs users and a user interface", source: I },
      { id: "usability.operability", name: "Operability", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs users and a user interface", source: I },
      { id: "usability.user-error-protection", name: "User error protection", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs a user interface", source: W },
      { id: "usability.user-interface-aesthetics", name: "User interface aesthetics", name2023: "User engagement", assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs a user interface", source: W },
      { id: "usability.accessibility", name: "Accessibility", name2023: "Inclusivity", assessability: "IMPLEMENTED", assessabilityNote: "Accessibility lint of web markup only (images, form controls, links, language); not applicable to other code", source: W },
    ],
  },
  {
    id: "reliability",
    name: "Reliability",
    name2023: null,
    subs: [
      { id: "reliability.maturity", name: "Maturity", name2023: "Faultlessness", assessability: "IMPLEMENTED", assessabilityNote: "Bug-class lint findings and a clean dynamic run are weak indicators of fault density", source: null },
      { id: "reliability.availability", name: "Availability", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "A property of a running system over time", source: W },
      { id: "reliability.fault-tolerance", name: "Fault tolerance", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Error-handling presence around async work is a per-file proxy", source: null },
      { id: "reliability.recoverability", name: "Recoverability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Retry, timeout and cleanup patterns around I/O, detected statically per file", source: null },
    ],
  },
  {
    id: "security",
    name: "Security",
    name2023: null,
    subs: [
      { id: "security.confidentiality", name: "Confidentiality", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Hard-coded secrets are a proxy for exposure of confidential data", source: W },
      { id: "security.integrity", name: "Integrity", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Injection and traversal patterns, insecure APIs and known-vulnerable dependencies; pattern based, no taint analysis", source: W },
      { id: "security.non-repudiation", name: "Non-repudiation", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs signing or audit design, not visible as a code pattern", source: W },
      { id: "security.accountability", name: "Accountability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Logging presence is a weak proxy for actions being traceable", source: W },
      { id: "security.authenticity", name: "Authenticity", name2023: null, assessability: "PLANNED", assessabilityNote: "Authentication and token-verification patterns could be detected statically", source: W },
    ],
  },
  {
    id: "maintainability",
    name: "Maintainability",
    name2023: null,
    subs: [
      { id: "maintainability.modularity", name: "Modularity", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Coupling, import cycles and oversized classes", source: W },
      { id: "maintainability.reusability", name: "Reusability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Duplication is the inverse signal; no direct reuse measure exists", source: W },
      { id: "maintainability.analysability", name: "Analysability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Function length, documentation coverage and lint hygiene", source: null },
      { id: "maintainability.modifiability", name: "Modifiability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Duplication and coupling raise the cost of change", source: W },
      { id: "maintainability.testability", name: "Testability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Cyclomatic complexity bounds the tests needed; test-to-code ratio shows tests exist", source: null },
    ],
  },
  {
    id: "portability",
    name: "Portability",
    name2023: "Flexibility",
    subs: [
      { id: "portability.adaptability", name: "Adaptability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Hard-coded environment assumptions (localhost, absolute paths, fixed ports) detected statically", source: null },
      { id: "portability.installability", name: "Installability", name2023: null, assessability: "IMPLEMENTED", assessabilityNote: "Share of declared dependencies pinned to exact versions in a manifest; a lockfile cannot be seen in a single input", source: null },
      { id: "portability.replaceability", name: "Replaceability", name2023: null, assessability: "OUT_OF_SCOPE", assessabilityNote: "Needs the product it would replace", source: null },
    ],
  },
];

export const ISO_25010_TOTAL_SUBS = ISO_25010_2011.reduce((n, c) => n + c.subs.length, 0);

export const MODEL_NOTES: readonly string[] = [
  "ISO/IEC 25010 is a quality model, not a measurement method. It defines characteristics and sub-characteristics; it gives no formulas or thresholds. Measures are in ISO/IEC 25023.",
  "ECQS maps its signals onto this model. A mapping is ECQS's judgement and every mapped signal is an indirect indicator, so 'aligned with the model' is the claim, never 'compliant' or 'derived from the standard'.",
  "The 2011 edition is shown. The 2023 edition renames Usability to Interaction capability and Portability to Flexibility, adds Safety, and changes some sub-characteristics. 2023 names here are not verified against the standard.",
  "Sub-characteristics with no source were not confirmed against an openable source and must be checked against the purchased standard.",
  "The standard also has a quality-in-use model (effectiveness, efficiency, satisfaction, freedom from risk, context coverage). It needs real users and is outside ECQS.",
];

export const ISO_25010_EDITION = "2011" as const;

const SUB_BY_ID = new Map(ISO_25010_2011.flatMap((c) => c.subs.map((s) => [s.id, { sub: s, characteristic: c }] as const)));

export function findSub(id: string) {
  return SUB_BY_ID.get(id);
}
