import { Linter } from "eslint";
import type { SampledFile } from "./sample-parser";
import { languageForPath } from "./sample-parser";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const tsParser = require("@typescript-eslint/parser");

const linter = new Linter();
linter.defineParser("ts-parser", tsParser);

const COMPLEXITY_MESSAGE = /has a complexity of (\d+)/;

export interface PerformanceSignal {
  avgCyclomaticComplexity: number;
  maxCyclomaticComplexity: number;
  functionsOverThreshold: number; // > 15 (spec §9.1 warning threshold)
}

// Reuses ESLint's built-in `complexity` rule as the cyclomatic-complexity
// extractor (spec §9.1's `CC = E - N + 2P`) — set threshold 0 so every
// function is reported and its complexity value can be parsed out of the
// message, rather than only functions that exceed a limit.
export function computeCyclomaticComplexity(files: SampledFile[]): PerformanceSignal {
  const complexities: number[] = [];

  for (const file of files) {
    const lang = languageForPath(file.path);
    if (!lang) continue;
    const isTs = lang === "typescript" || lang === "tsx";

    let messages: ReturnType<Linter["verify"]>;
    try {
      messages = linter.verify(file.content, {
        parser: isTs ? "ts-parser" : undefined,
        parserOptions: { ecmaVersion: 2022, sourceType: "module", ecmaFeatures: { jsx: true } },
        env: { es2022: true, browser: true, node: true },
        rules: { complexity: ["warn", 0] },
      });
    } catch {
      continue; // unparseable sample fragment — skip rather than fail the whole extraction
    }

    for (const m of messages) {
      const match = COMPLEXITY_MESSAGE.exec(m.message);
      if (match) complexities.push(Number(match[1]));
    }
  }

  if (complexities.length === 0) {
    return { avgCyclomaticComplexity: 0, maxCyclomaticComplexity: 0, functionsOverThreshold: 0 };
  }

  return {
    avgCyclomaticComplexity: complexities.reduce((s, c) => s + c, 0) / complexities.length,
    maxCyclomaticComplexity: Math.max(...complexities),
    functionsOverThreshold: complexities.filter((c) => c > 15).length,
  };
}
