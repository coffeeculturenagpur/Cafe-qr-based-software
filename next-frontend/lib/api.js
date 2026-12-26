const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const DEFAULT_READ_TIMEOUT_MS = 15000;
const DEFAULT_WRITE_TIMEOUT_MS = 30000;

export function getApiBaseUrl() {
  if (!API_BASE_URL) return "";
  return API_BASE_URL.replace(/\/$/, "");
}

export function sanitizeHttpUrl(raw, { allowRelative = false } = {}) {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (/[\u0000-\u001F\u007F]/.test(val)) return "";
  if (allowRelative && val.startsWith("/") && !val.startsWith("//")) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export async function apiFetch(path, options = {}) {
  const baseUrl = getApiBaseUrl();
  // If NEXT_PUBLIC_API_BASE_URL isn't provided, fall back to relative URLs.
  // In local dev this pairs with Next rewrites to proxy /api/* to the backend.
  const isAbsoluteUrl = /^https?:\/\//i.test(path);
  const url = isAbsoluteUrl ? path : `${baseUrl}${path}`;

  const {
    timeoutMs: explicitTimeoutMs,
    signal: externalSignal,
    ...fetchOptions
  } = options;

  const method = String(fetchOptions.method || "GET").toUpperCase();
  const timeoutMs =
    typeof explicitTimeoutMs === "number"
      ? explicitTimeoutMs
      : method === "GET" || method === "HEAD"
        ? DEFAULT_READ_TIMEOUT_MS
        : DEFAULT_WRITE_TIMEOUT_MS;
  const hasBody = typeof fetchOptions.body !== "undefined" && fetchOptions.body !== null;
  const isFormDataBody = typeof FormData !== "undefined" && hasBody && fetchOptions.body instanceof FormData;
  const shouldSetJsonContentType = hasBody && !isFormDataBody && method !== "GET" && method !== "HEAD";

  const controller = new AbortController();
  let timedOut = false;
  let timeoutId = null;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  if (typeof timeoutMs === "number" && timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  let res;
  try {
    res = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
      credentials:
        fetchOptions.credentials ?? (isAbsoluteUrl && typeof window !== "undefined" && !url.startsWith(window.location.origin) ? "same-origin" : "include"),
      headers: {
        ...(shouldSetJsonContentType ? { "Content-Type": "application/json" } : {}),
        ...(fetchOptions.headers || {}),
      },
    });
  } catch (err) {
    if (timedOut && err?.name === "AbortError") {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s. Please check that the server is running.`);
    }
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }

  const text = await res.text();
  const contentType = res.headers.get("content-type") || "";
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (contentType.includes("application/json")) {
        data = { message: "Invalid JSON response from server" };
      } else {
        data = {
          message:
            text.startsWith("<!DOCTYPE") || text.startsWith("<html")
              ? `Non-JSON response from ${url}`
              : text,
        };
      }
    }
  }

  if (!res.ok) {
    const message = data?.message || `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data;
}
