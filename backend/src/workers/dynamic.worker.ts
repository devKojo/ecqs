import { Worker } from "bullmq";
import { redisConnection } from "@infra/redis/connection";

export const dynamicWorker = new Worker(
  "ecqs-dynamic-analysis",
  async (job) => {
    // Placeholder: sandboxed execution implemented in Phase 4
    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 2 }
);
