import { Queue } from "bullmq";
import { redisConnection } from "@infra/redis/connection";
import type { AnalysisJobData } from "./analysis-job.types";

export const staticAnalysisQueue = new Queue<AnalysisJobData>("ecqs-static-analysis", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: 100,
    removeOnFail: false,
  },
});
