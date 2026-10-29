/**
 * Client for the vane-busybar plugin: events, requests, player faces and the server icon. A port
 * of the barmc bridge's `server.py`, polling instead of streaming.
 *
 * The bridge holds `GET /events` open as a server-sent-events stream. On the Bar that is not
 * possible: the firmware ends any fetch that receives nothing for 5 s (FETCH_INACTIVITY_TIMEOUT_MS
 * in its lib/fetch), and it reboots when an app is quit while a body reader has a `read()`
 * pending (the promise queue check in js_runner's js_readable_stream.c). So the app uses the
 * plugin's poll mode, `GET /events?poll=<seconds>&session=<id>`: each poll answers at once when
 * events are queued, or after a few seconds without, and is read whole with `text()`, which is
 * safe to leave pending when the app is quit. Events between polls wait in the session.
 *
 * The runtime's AbortController cannot abort (`abort()` throws), so a request that hangs is left
 * to settle on its own.
 */

import { device } from "@shared/device";
import { parseEvents, type StreamEvent } from "./sse";

/** How long an idle poll waits for an event; under the firmware's 5 s inactivity limit. */
const POLL_SECONDS = 3;
/** Response header with the poll session id; a plugin without poll mode does not send it. */
const SESSION_HEADER = "X-Busybar-Session";
/** How long to wait for the response headers: a poll's wait, plus room for the network. */
const CONNECT_TIMEOUT_MS = (POLL_SECONDS + 7) * 1000;
const MAX_BACKOFF_MS = 15_000;
/** Without Wi-Fi, with a refused certificate or an outdated plugin, retry this rarely. */
const SLOW_RETRY_MS = 60_000;
/** An empty poll answered sooner than this is not waiting as it should; pause before the next. */
const MIN_EMPTY_POLL_MS = 1000;
/** Largest image accepted: faces are ~100 bytes, server icons a few KiB. */
const MAX_IMAGE_BYTES = 32 * 1024;

export type StreamStatus =
  | { state: "connected" }
  | { state: "retrying"; reason: string; inMs: number }
  /** The plugin answers, but has no poll mode yet. */
  | { state: "outdated" }
  /** The server refused the token: revoked, or replaced by a newer `/busybar link`. */
  | { state: "rejected" };

export interface StreamHandlers {
  event(event: StreamEvent): void;
  status(status: StreamStatus): void;
}

/** What one poll came to. */
type PollResult = { events: number } | "rejected" | "outdated";

/**
 * Talks to vane-busybar at `server` with the token from `/busybar link`. `start()` keeps polling,
 * with backoff on failures, until `stop()` or until the token is rejected.
 */
export class PluginClient {
  private stopped = false;
  private session: string | null = null;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;
  private wake: (() => void) | null = null;
  private readonly headers: Record<string, string>;
  private readonly server: string;
  private readonly handlers: StreamHandlers;

  constructor(server: string, token: string, handlers: StreamHandlers) {
    this.server = server;
    this.handlers = handlers;
    this.headers = { Authorization: `Bearer ${token}` };
  }

  start(): void {
    void this.run().catch((err: unknown) => console.error(`vane-busybar: polling stopped: ${message(err)}`));
  }

  /** Stops polling and cancels any pending retry. A poll already sent still settles. */
  stop(): void {
    this.stopped = true;
    if (this.sleepTimer !== null) clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
    this.wake?.();
    this.wake = null;
  }

  private async run(): Promise<void> {
    let delay = 1000;
    let connected = false;
    while (!this.stopped) {
      let reason: string;
      let wait: number;
      try {
        const started = Date.now();
        const result = await this.poll();
        if (this.stopped) return;
        if (result === "rejected") {
          this.handlers.status({ state: "rejected" });
          return;
        }
        if (result !== "outdated") {
          delay = 1000;
          if (!connected) this.handlers.status({ state: "connected" });
          connected = true;
          if (result.events === 0 && Date.now() - started < MIN_EMPTY_POLL_MS) await this.sleep(MIN_EMPTY_POLL_MS);
          continue;
        }
        this.handlers.status({ state: "outdated" });
        reason = "plugin without poll mode";
        wait = SLOW_RETRY_MS;
      } catch (err) {
        reason = message(err);
        // mbedTLS reports a certificate it cannot verify as a failed handshake; retrying soon will not help.
        wait = /TLS|certificate/i.test(reason) ? SLOW_RETRY_MS : delay;
      }
      connected = false;
      if (this.stopped) return;
      if (!(await wifiConnected())) {
        reason = "no Wi-Fi";
        wait = SLOW_RETRY_MS;
      }
      // Jitter, so bars that lost the server together do not all return in the same second.
      const jittered = Math.round(wait * (0.5 + Math.random()));
      // console.warn is missing on older firmware; error is also the only level the device log keeps.
      console.error(`vane-busybar: server unavailable (${reason}); retrying in ${Math.round(jittered / 1000)} s`);
      if (reason !== "plugin without poll mode") this.handlers.status({ state: "retrying", reason, inMs: jittered });
      await this.sleep(jittered);
      delay = Math.min(delay * 2, MAX_BACKOFF_MS);
    }
  }

  /** One poll: hands its events to the handler and remembers the session it names. */
  private async poll(): Promise<PollResult> {
    let url = `${this.server}/events?poll=${POLL_SECONDS}`;
    if (this.session !== null) url += `&session=${encodeURIComponent(this.session)}`;
    const response = await this.fetchWithin(url, { Accept: "text/event-stream" });
    if (response.status === 401) {
      discard(response);
      return "rejected";
    }
    if (response.status !== 200) {
      discard(response);
      throw new Error(`HTTP ${response.status}`);
    }
    const session = response.headers.get(SESSION_HEADER);
    if (!session) {
      // An older plugin answers with an endless stream; let the firmware end it.
      discard(response);
      return "outdated";
    }
    this.session = session;
    const events = parseEvents(await response.text());
    for (const event of events) {
      if (this.stopped) break;
      // One event the app cannot handle must not end polling.
      try {
        this.handlers.event(event);
      } catch (err) {
        console.error(`vane-busybar: could not handle ${event.kind}: ${message(err)}`);
      }
    }
    return { events: events.length };
  }

  /** Sends a request such as `{type: "presence.set", busy: true}`. Never throws. */
  async send(request: Record<string, unknown>): Promise<void> {
    try {
      const response = await this.fetchWithin(`${this.server}/action`, { "Content-Type": "application/json" }, {
        method: "POST",
        body: JSON.stringify(request),
      });
      discard(response);
      if (response.status === 403) console.error(`vane-busybar: request ${request.type} refused: not allowed for this player`);
      else if (response.status !== 202) console.error(`vane-busybar: request ${request.type} answered ${response.status}`);
    } catch (err) {
      console.error(`vane-busybar: request ${request.type} failed: ${message(err)}`);
    }
  }

  /** A player's 8x8 face PNG for the skin id from a join or quit event, or null. Never throws. */
  head(skin: string): Promise<Uint8Array | null> {
    return this.image(`/head/${encodeURIComponent(skin)}`);
  }

  /** The server icon PNG, or null if the server has none. Never throws. */
  icon(): Promise<Uint8Array | null> {
    return this.image("/icon");
  }

  private async image(path: string): Promise<Uint8Array | null> {
    try {
      const response = await this.fetchWithin(this.server + path, {});
      const length = Number(response.headers.get("Content-Length") ?? "0");
      if (response.status !== 200 || length > MAX_IMAGE_BYTES) {
        discard(response);
        if (response.status !== 200 && response.status !== 404) {
          console.error(`vane-busybar: ${path} answered ${response.status}`);
        }
        return null;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      return bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
    } catch (err) {
      console.error(`vane-busybar: could not fetch ${path}: ${message(err)}`);
      return null;
    }
  }

  /**
   * fetch with the token, giving up on the headers after CONNECT_TIMEOUT_MS. A response that
   * arrives after that has its body discarded, so the connection does not linger.
   */
  private fetchWithin(url: string, headers: Record<string, string>, init: RequestInit = {}): Promise<Response> {
    return new Promise((resolve, reject) => {
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        reject(new Error("timed out"));
      }, CONNECT_TIMEOUT_MS);
      fetch(url, { ...init, headers: { ...this.headers, ...headers } }).then(
        (response) => {
          clearTimeout(timer);
          if (late) discard(response);
          else resolve(response);
        },
        (err: unknown) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  /** Waits `ms`, or less if `stop()` is called meanwhile. */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.wake = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.wake = null;
        resolve();
      }, ms);
    });
  }
}

/** Whether the Bar is on Wi-Fi; true when it cannot tell, so a failed check never blocks retries. */
async function wifiConnected(): Promise<boolean> {
  try {
    const status = await device.WifiStatusGet();
    return status.state === undefined || status.state === "connected";
  } catch {
    return true;
  }
}

/**
 * Drops a response body without keeping it. `text()` rather than a reader: the firmware reboots
 * the Bar if the app quits while a reader's `read()` is pending, while a pending `text()` is safe.
 */
function discard(response: Response): void {
  response.text().catch(() => {});
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
