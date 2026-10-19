interface FetchErrorLike {
  // The body is whatever the other end sent: our API sends `{ error: "<sentence>" }`, but a proxy, the
  // Nuxt server or a load balancer can answer with anything (Nitro's own envelope has `error: true`).
  response?: { status?: number; _data?: unknown };
  statusCode?: number;
  message?: string;
  name?: string;
}

const STATUS_MESSAGES: Record<number, string> = {
  400: "That request wasn't valid. Please check your input and try again.",
  401: "Your session has expired. Please sign in again.",
  403: "You don't have permission to do that.",
  404: "We couldn't find what you were looking for.",
  408: "The request timed out. Please try again.",
  409: "That conflicts with existing data.",
  413: "That's too large to upload.",
  422: "We couldn't process that input.",
  429: "You're doing that too quickly. Please wait a moment and try again.",
  500: "Something went wrong on our side. Please try again in a moment.",
  502: "An upstream service failed to respond. Please try again.",
  503: "This service is temporarily unavailable. Please try again shortly.",
  504: "The server took too long to respond. Please try again.",
};

// Server messages that are codes rather than sentences.
const CODE_MESSAGES: Record<string, string> = {
  ValidationError: "Please check the highlighted fields and try again.",
  InternalServerError: STATUS_MESSAGES[500]!,
};

interface ApiBody {
  error?: string;
  message?: string;
  details?: { fieldErrors?: Record<string, string[] | undefined>; formErrors?: string[] };
}

// Narrows an arbitrary response body to what we can safely show. Only non-empty strings are accepted as
// messages: a boolean `error: true` (Nitro/H3), an object or an HTML page must never become the text a
// user sees.
function asApiBody(raw: unknown): ApiBody | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const body = raw as Record<string, unknown>;
  // `error: true` is the H3/Nitro envelope (`{ url, statusCode, statusMessage, message, error: true }`): it
  // means the web server answered, not our API, and its `message` is framework text, not user-facing.
  if (body.error === true) return undefined;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const details = typeof body.details === "object" && body.details !== null ? (body.details as ApiBody["details"]) : undefined;
  return { error: text(body.error), message: text(body.message), details };
}

export function apiErrorStatus(err: unknown): number | undefined {
  const e = err as FetchErrorLike & { status?: number };
  return e?.response?.status ?? e?.statusCode ?? e?.status;
}

// Turns whatever $fetch/ofetch threw into a sentence a user can act on:
// prefers the API's own message, falls back to a per-status message, and
// recognises "server unreachable" (no response at all).
export function friendlyApiMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  const e = (err ?? {}) as FetchErrorLike;
  const status = e.response?.status ?? e.statusCode;
  const data = asApiBody(e.response?._data);

  if (!e.response && status === undefined) {
    const raw = `${e.name ?? ""} ${e.message ?? ""}`;
    if (/fetch failed|failed to fetch|networkerror|network request failed|load failed|ECONNREFUSED|ERR_/i.test(raw)) {
      return "Can't reach the server. Check your connection and try again.";
    }
    if (/abort|timeout/i.test(raw)) return "The request timed out. Please try again.";
  }

  // The API now sends a readable sentence in `error`; the bare code names below only come from
  // older responses, in which case the first field-level message is the next best thing.
  const serverMessage = data?.error ?? data?.message;
  if (serverMessage && !(serverMessage in CODE_MESSAGES)) return serverMessage;

  // A 404/405 whose body isn't one of our API's error sentences means the request never reached the
  // API at all (it hit the web server, a proxy, or the wrong port) - say that instead of "not found".
  if ((status === 404 || status === 405) && !serverMessage) {
    return "We couldn't reach the ECQS server for that request. The API may be offline or its address misconfigured. Please try again shortly.";
  }

  const fieldErrors = data?.details?.fieldErrors;
  if (fieldErrors) {
    const first = Object.values(fieldErrors).flat().find((m): m is string => Boolean(m));
    if (first) return first;
  }
  const formError = data?.details?.formErrors?.[0];
  if (formError) return formError;
  if (serverMessage) return CODE_MESSAGES[serverMessage] ?? serverMessage;

  if (status && STATUS_MESSAGES[status]) return STATUS_MESSAGES[status]!;
  if (status && status >= 500) return STATUS_MESSAGES[500]!;
  return fallback;
}
