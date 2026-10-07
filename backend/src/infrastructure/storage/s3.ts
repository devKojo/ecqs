import { S3Client } from "@aws-sdk/client-s3";

// Without explicit timeouts a stalled connection to S3 simply hangs the request
// until the platform kills it. Bounding each attempt turns a network stall into
// an error the caller can handle; with one retry the worst case is roughly
// 2 x (connect + request) timeouts, i.e. under a minute.
const CONNECT_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 2;

export const s3Client = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
  maxAttempts: MAX_ATTEMPTS,
  requestHandler: { connectionTimeout: CONNECT_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS },
  ...(process.env.S3_ENDPOINT
    ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true }
    : {}),
});
