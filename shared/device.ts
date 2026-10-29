import type {
  AppSettingsDocument,
  AppsSettingsGetParams,
  DisplayClearParams,
  DisplayDrawParams,
  SuccessResponse,
  WifiStatusResponse,
} from "@busy-app/busy-lib";

// A small client for the few endpoints this app calls, with the same method names as busy-lib's
// BusyBar. JerryScript keeps every loaded script compiled in the app heap, and the full client
// (every API, plus its request middleware) took a large share of the 128 KiB.

const BASE = (__BUSY_ADDR__.includes("://") ? __BUSY_ADDR__ : `http://${__BUSY_ADDR__}`).replace(/\/$/, "") + "/api";

/**
 * Gives up on a request after this long. Longer than busy-lib's 3 s: timers run on wall time, and
 * a few seconds of work on the app's own thread (decoding a server icon) would otherwise expire a
 * request that was answered at once.
 */
const TIMEOUT_MS = 10_000;

async function call<T>(method: string, path: string, query?: Record<string, string>, body?: unknown): Promise<T> {
  let url = BASE + path;
  if (query) {
    url += "?" + Object.keys(query).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`).join("&");
  }
  // Keys are only set when used: the runtime's fetch refuses options that are present but undefined.
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const request = fetch(url, init);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${method} ${path}: timed out`)), TIMEOUT_MS);
  });
  try {
    const response = await Promise.race([request, timeout]);
    const text = await response.text();
    let data: unknown = undefined;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      // Not JSON: an HTML error page, for one.
    }
    if (!response.ok) {
      const reason = (data as { error?: string } | undefined)?.error ?? `HTTP ${response.status}`;
      throw new Error(`${method} ${path}: ${reason}`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Shared device client. */
export const device = {
  DisplayDraw: (params: DisplayDrawParams) => call<SuccessResponse>("POST", "/display/draw", undefined, params),
  DisplayClear: ({ application_name, element_ids }: DisplayClearParams = {}) =>
    call<SuccessResponse>("DELETE", "/display/draw", undefined, { application_name, element_ids }),
  WifiStatusGet: () => call<WifiStatusResponse>("GET", "/wifi/status"),
  AppsSettingsGet: ({ app_id }: AppsSettingsGetParams) => call<AppSettingsDocument>("GET", "/apps/settings", { app_id }),
};
