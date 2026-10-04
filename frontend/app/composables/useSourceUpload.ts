// Browser side of the workspace file/ZIP upload: the file goes straight to S3 on a
// presigned URL (never through our API), then the API opens the stored object -
// returning a single file's text, or a ZIP's file listing to choose from.
export class UploadFailedError extends Error {}

export interface PresignedUpload {
  key: string;
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresInSeconds: number;
  kind: "file" | "zip";
  maxBytes: number;
}

export interface InspectedUpload {
  kind: "file" | "zip";
  files: { path: string; size: number; content?: string }[];
  skipped: { path: string; reason: string }[];
  truncated: boolean;
}

export type UploadStage = "preparing" | "uploading" | "processing";

export interface UploadProgress {
  name: string;
  stage: UploadStage;
  percent: number;
}

// fetch() can't report upload progress, so the S3 PUT uses XMLHttpRequest.
function putToS3(upload: PresignedUpload, file: File, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(upload.method, upload.url);
    for (const [name, value] of Object.entries(upload.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new UploadFailedError(`S3 rejected the upload (HTTP ${xhr.status}). The upload link may have expired - try again.`));
    };
    xhr.onerror = () =>
      reject(new UploadFailedError("Couldn't upload to S3. If this keeps happening, the bucket's CORS rule must allow PUT from this site."));
    xhr.onabort = () => reject(new UploadFailedError("Upload cancelled"));
    xhr.send(file);
  });
}

export function useSourceUpload() {
  const { request } = useApi();

  // Uploads `file` to S3 and returns what the API found in it.
  async function uploadAndInspect(file: File, onProgress: (progress: UploadProgress) => void): Promise<{ key: string; result: InspectedUpload }> {
    const report = (stage: UploadStage, percent: number) => onProgress({ name: file.name, stage, percent });

    report("preparing", 0);
    const presigned = await request<PresignedUpload>("/workspace/uploads/presign", {
      method: "POST",
      body: { filename: file.name, size: file.size },
    });

    report("uploading", 0);
    await putToS3(presigned, file, (percent) => report("uploading", percent));

    report("processing", 100);
    const result = await request<InspectedUpload>("/workspace/uploads/inspect", { method: "POST", body: { key: presigned.key } });
    return { key: presigned.key, result };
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
