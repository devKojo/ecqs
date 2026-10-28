interface ScoredSides {
  winner?: "A" | "B" | "tie";
  scoreDelta?: number;
  refactorQuality: { A: { score: number }; B: { score: number } };
}

export interface CompareOutcome {
  winner: "A" | "B" | "tie";
  // Source A's ECQS score minus Source B's, rounded to one decimal.
  delta: number;
  label: string;
}

// The winner is always the higher-scoring side, whatever the AI's own verdict said, so the badge can never
// contradict the scores shown next to it. Results saved before the server did this are re-derived the same way.
export function compareOutcome(result: ScoredSides): CompareOutcome {
  const delta = Math.round((result.refactorQuality.A.score - result.refactorQuality.B.score) * 10) / 10;
  const winner = delta > 0 ? "A" : delta < 0 ? "B" : "tie";
  const label = winner === "tie" ? "Tie - both sources score the same" : `Source ${winner} (+${Math.abs(delta).toFixed(1)} points)`;
  return { winner, delta, label };
}
