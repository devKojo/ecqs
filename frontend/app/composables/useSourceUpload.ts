// Browser side of the workspace file/ZIP upload. The file is POSTed to our API, which
// validates it and writes it to S3 - so the bucket needs no CORS rule - and answers with
// a single file's text, or a ZIP's file listing to choose from.
export class UploadFailedError extends Error {}

// Mirrors the server's limits (backend upload/zip-extract.ts) so an oversized file is
// refused instantly instead of after a long upload. The server enforces them regardless.
export const MAX_SOURCE_BYTES = 200_000;
export const MAX_ZIP_BYTES = 10 * 1024 * 1024;

// Mirrors the server's accepted source/text types, so the file picker only offers files
// the server will take (a user can still override the filter, and the server re-checks).
export const SOURCE_FILE_ACCEPT = [
  "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "py", "html", "htm", "xml", "css", "scss", "less",
  "java", "kt", "kts", "rb", "go", "rs", "sh", "bash", "zsh", "json", "yaml", "yml", "toml", "md", "txt",
  "c", "h", "cpp", "cc", "cxx", "hpp", "hxx", "cs", "csproj", "php", "swift", "sql", "gradle", "properties",
  "ini", "cfg", "conf", "env", "vue", "svelte",
]
  .map((ext) => `.${ext}`)
  .join(",");

export interface InspectedUpload {
  kind: "file" | "zip";
  files: { path: string; size: number; content?: string }[];
  skipped: { path: string; reason: string }[];
  truncated: boolean;
}

interface StoredUpload extends InspectedUpload {
  key: string;
}

// "uploading": bytes are on their way to our API. "processing": all sent - the server
// is validating the file and writing it to S3.
export type UploadStage = "uploading" | "processing";

export interface UploadProgress {
  name: string;
  stage: UploadStage;
  percent: number;
}

const UPLOAD_TIMEOUT_MS = 120_000;

function limitFor(file: File): { kind: string; max: number } {
  return file.name.toLowerCase().endsWith(".zip") ? { kind: "ZIP archives", max: MAX_ZIP_BYTES } : { kind: "Source files", max: MAX_SOURCE_BYTES };
}

function describeSize(bytes: number): string {
  return bytes >= 1_000_000 ? `${Math.round(bytes / 1_000_000)} MB` : `${Math.round(bytes / 1000)} KB`;
}

export function useSourceUpload() {
  const { request } = useApi();
  const config = useRuntimeConfig();
  const auth = useAuthStore();

  // fetch() can't report upload progress, so the POST uses XMLHttpRequest.
  function postFile(file: File, onProgress: (progress: UploadProgress) => void): Promise<StoredUpload> {
    const report = (stage: UploadStage, percent: number) => onProgress({ name: file.name, stage, percent });

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${config.public.apiBase}/workspace/uploads`);
      if (auth.token) xhr.setRequestHeader("Authorization", `Bearer ${auth.token}`);
      xhr.timeout = UPLOAD_TIMEOUT_MS;

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) report("uploading", Math.round((event.loaded / event.total) * 100));
      };
      xhr.upload.onload = () => report("processing", 100);

      xhr.onload = () => {
        let body: (Partial<StoredUpload> & { error?: string }) | null = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          // non-JSON error page - fall through to the generic message
        }

        if (xhr.status >= 200 && xhr.status < 300 && body?.key) {
          resolve(body as StoredUpload);
          return;
        }
        if (xhr.status === 401) handleUnauthorized();
        // Only a real sentence from our API is shown; anything else (e.g. `error: true` from the web server) gets the generic text.
        const apiMessage = typeof body?.error === "string" && body.error.trim() ? body.error : null;
        reject(new UploadFailedError(apiMessage ?? `The upload failed (HTTP ${xhr.status}). Please try again.`));
      };
      xhr.onerror = () => reject(new UploadFailedError("Couldn't reach the server. Check your connection and try again."));
      xhr.ontimeout = () => reject(new UploadFailedError("The upload timed out. Please try again."));
      xhr.onabort = () => reject(new UploadFailedError("Upload cancelled"));

      const form = new FormData();
      form.append("file", file);
      report("uploading", 0);
      xhr.send(form);
    });
  }

  // Uploads `file` (stored in S3 by the server) and returns what the server found in it.
  async function uploadAndInspect(file: File, onProgress: (progress: UploadProgress) => void): Promise<{ key: string; result: InspectedUpload }> {
    const { kind, max } = limitFor(file);
    if (file.size === 0) throw new UploadFailedError("The file is empty");
    if (file.size > max) throw new UploadFailedError(`${kind} can be at most ${describeSize(max)}. Please choose a smaller file.`);

    const stored = await postFile(file, onProgress);
    return { key: stored.key, result: stored };
  }

  // Reads the chosen entries' text out of an uploaded ZIP.
  async function readFromUpload(key: string, paths: string[]): Promise<{ path: string; content: string }[]> {
    const response = await request<{ files: { path: string; content: string }[] }>("/workspace/uploads/read", {
      method: "POST",
      body: { key, paths },
    });
    return response.files;
  }

  return { uploadAndInspect, readFromUpload };
}
