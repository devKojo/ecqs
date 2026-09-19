import { Worker } from "bullmq";
import { redisConnection } from "@infra/redis/connection";

export const aiWorker = new Worker(
  "ecqs-ai-analysis",
  async (job) => {
    // Placeholder: LLM-based evaluation implemented in Phase 4
    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 3 }
);
