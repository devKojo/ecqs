import { Queue } from "bullmq";
import { redisConnection } from "@infra/redis/connection";

export const staticAnalysisQueue = new Queue("ecqs-static-analysis", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: 100,
    removeOnFail: false,
  },
});
