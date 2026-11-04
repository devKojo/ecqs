import type { Trace, VerifyResult } from "~/types/trace";

// Recorded mode (traceability UI spec 6, 10): the trace comes with the run's response or from history, so this is one
// read of the stored document. Live streaming is deferred until the API streams per-check events; nothing here draws
// simulated progress.
export function useTrace() {
  const { request } = useApi();

  // A trace already in hand (from the run's response) is used as is; otherwise the stored one is fetched.
  async function load(runId: string): Promise<Trace> {
    return request<Trace>(`/workspace-history/${runId}/trace`);
  }

  // Re-checks the hash chain and recomputes every formula from the stored inputs, server-side.
  async function verify(runId: string): Promise<VerifyResult> {
    return request<VerifyResult>(`/workspace-history/${runId}/trace/verify`, { method: "POST" });
  }

  // The proof JSON. The server refuses (409) when the run was not saved or integrity failed.
  async function exportProof(runId: string): Promise<Blob> {
    const proof = await request<unknown>(`/workspace-history/${runId}/trace/export`);
    return new Blob([JSON.stringify(proof, null, 2)], { type: "application/json" });
  }

  return { load, verify, exportProof };
}
