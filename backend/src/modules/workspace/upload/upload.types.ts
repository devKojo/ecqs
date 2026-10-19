import { z } from "zod";

export const readUploadSchema = z.object({
  key: z.string().min(1).max(1024),
  // Entries to open from a ZIP (ignored for a single-file upload). Capped at the
  // two editors' worth plus a little slack.
  paths: z.array(z.string().min(1).max(1024)).max(4).optional(),
});

export type UploadKind = "file" | "zip";

// What the upload endpoint returns once the file is safely in S3.
export interface StoredUpload {
  // S3 object key; pass it back to /uploads/read to open ZIP entries.
  key: string;
  kind: UploadKind;
  // For a single file, `content` is included; for a ZIP this is just the listing.
  files: { path: string; size: number; content?: string }[];
  skipped: { path: string; reason: string }[];
  truncated: boolean;
}

export interface ReadUploadResult {
  files: { path: string; content: string }[];
}
