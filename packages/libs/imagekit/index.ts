/**
 * Product and shop images are stored on ImageKit. This is a small client for
 * the two calls Ebuy makes (upload and delete), with the private key sent
 * only from the server.
 *
 *   upload: POST {upload host}/api/v1/files/upload   (multipart form)
 *   delete: DELETE {api host}/v1/files/{fileId}
 *
 * IMAGEKIT_API_BASE_URL replaces both hosts; only the browser tests set it
 * (a fake ImageKit, apps/web-e2e), and production refuses it
 * (packages/utils/config/production.ts) since the private key is sent there.
 */

const UPLOAD_HOST = "https://upload.imagekit.io";
const API_HOST = "https://api.imagekit.io";
const REQUEST_TIMEOUT_MS = 30_000;

/** Storing or deleting an image failed; the message is safe to log, not to show. */
export class ImageStorageError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
  }

  /** ImageKit refused this file itself (e.g. not a valid image): trying again will not help. */
  get fileRejected() {
    return this.status !== undefined && this.status >= 400 && this.status < 500 && ![401, 403, 429].includes(this.status);
  }
}

const hosts = () => {
  const override = (process.env.IMAGEKIT_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!override) return { upload: UPLOAD_HOST, api: API_HOST };
  let url: URL;
  try {
    url = new URL(override);
  } catch {
    throw new ImageStorageError("IMAGEKIT_API_BASE_URL is not a valid URL");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && local))) {
    throw new ImageStorageError("IMAGEKIT_API_BASE_URL must be https:// (http:// only for localhost)");
  }
  return { upload: override, api: override };
};

const authorization = () => {
  const key = process.env.IMAGEKIT_PRIVATE_KEY;
  if (!key) throw new ImageStorageError("IMAGEKIT_PRIVATE_KEY is not set: images cannot be stored");
  return `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
};

const failure = async (response: Response, action: string) => {
  let detail = "";
  try {
    detail = ((await response.json()) as { message?: string }).message ?? "";
  } catch {
    // Not JSON: the status says enough.
  }
  return new ImageStorageError(`ImageKit ${action} failed (${response.status})${detail ? `: ${detail}` : ""}`.slice(0, 300), response.status);
};

const call = async (url: string, init: RequestInit, action: string) => {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new ImageStorageError(`ImageKit ${action} unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
};

/** Stores an image (base64, without the data: prefix) and returns its id and public URL. */
export const uploadImage = async (input: { base64: string; fileName: string; folder: string }) => {
  const { upload } = hosts();
  const form = new FormData();
  form.append("file", input.base64);
  form.append("fileName", input.fileName);
  form.append("folder", input.folder);
  form.append("useUniqueFileName", "true");
  const response = await call(`${upload}/api/v1/files/upload`, { method: "POST", headers: { Authorization: authorization() }, body: form }, "upload");
  if (!response.ok) throw await failure(response, "upload");
  const body = (await response.json()) as { fileId?: unknown; url?: unknown };
  if (typeof body.fileId !== "string" || typeof body.url !== "string") {
    throw new ImageStorageError("ImageKit upload returned no file id or URL");
  }
  return { fileId: body.fileId, url: body.url };
};

/** Deletes a stored image. One that is already gone counts as deleted. */
export const deleteImage = async (fileId: string) => {
  const { api } = hosts();
  const response = await call(`${api}/v1/files/${encodeURIComponent(fileId)}`, { method: "DELETE", headers: { Authorization: authorization() } }, "delete");
  if (!response.ok && response.status !== 404) throw await failure(response, "delete");
};
