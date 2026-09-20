import type { SampledFile } from "./sample-parser";
import { isTestFile } from "./sample-parser";

export interface TestingSignal {
  testToCodeRatio: number; // test LOC / production LOC (spec §9.5, target >= 0.5)
}

export function computeTestingSignal(files: SampledFile[]): TestingSignal {
  let testLoc = 0;
  let productionLoc = 0;

  for (const file of files) {
    const loc = file.content.split("\n").length;
    if (isTestFile(file.path)) testLoc += loc;
    else productionLoc += loc;
  }

  const testToCodeRatio = productionLoc === 0 ? (testLoc > 0 ? 1 : 0) : testLoc / productionLoc;
  return { testToCodeRatio };
}
