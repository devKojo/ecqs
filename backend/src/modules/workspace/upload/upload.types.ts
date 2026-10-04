import { z } from "zod";

export const presignUploadSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
});

export const inspectUploadSchema = z.object({
  key: z.string().min(1).max(1024),
});

export const readUploadSchema = z.object({
  key: z.string().min(1).max(1024),
  // Entries to open from a ZIP (ignored for a single-file upload). Capped at the
  // two editors' worth plus a little slack.
  paths: z.array(z.string().min(1).max(1024)).max(4).optional(),
});

export type PresignUploadInput = z.infer<typeof presignUploadSchema>;

export type UploadKind = "file" | "zip";

export interface PresignedUpload {
  key: string;
  url: string;
  method: "PUT";
  // Must be sent exactly as given: the signature covers the Content-Type.
  headers: Record<string, string>;
  expiresInSeconds: number;
  kind: UploadKind;
  maxBytes: number;
}

export interface InspectedUpload {
  kind: UploadKind;
  // For a single file, `content` is included; for a ZIP this is just the listing.
  files: { path: string; size: number; content?: string }[];
  skipped: { path: string; reason: string }[];
  truncated: boolean;
}

export interface ReadUploadResult {
  files: { path: string; content: string }[];
}
