/**
 * What the Bar should show, derived from vane-busybar events and the Bar's own inputs. A port
 * of the barmc bridge's `state.py`.
 *
 * It keeps a mirror of the server state, queues alerts by priority, rotates the idle screens,
 * and turns button presses into requests for the server. The renderer only ever sees a `Card`.
 * Times are in seconds.
 */

import { AMBER, CYAN, GREEN, GREY, PURPLE, RED, WHITE } from "./sprites";

export const ROTATE_SECONDS = 5;
export const FOCUS_SECONDS = 25 * 60;

/** Priorities: 1 info, 2 notice, 3 important, 4 critical. Focus mode only lets 4 through. */
export const CRITICAL = 4;

/**
 * More alerts of one kind than this within the window become one counting card, so a proxy
 * restart, an /advancement grant or a raid does not replay every event for minutes.
 */
const BURST_WINDOW = 5;
const BURST_THRESHOLD = 3;
const ALERT_SECONDS = 3.8;
/**
 * Non-critical alerts beyond this many in the queue are dropped, lowest priority first, and
 * alerts that waited longer than MAX_WAIT_SECONDS are skipped as stale. A "+N MORE" card says so.
 */
const MAX_QUEUE = 8;
const MAX_WAIT_SECONDS = 30;

const TICKS_PER_SECOND = 20;

/**
 * One screen: a 12x12 icon and two lines of text.
 *
 * `icon` is a sprite name (`bed`, `shield-denied`, ...), `server` / `server-grey` for the
 * server icon, or `head:<player>:<skin id>` for a player head.
 */
export interface Card {
  icon: string;
  line1: string;
  line2: string;
  color1: string;
  color2: string;
}

export function card(icon: string, line1: string, line2 = "", color1 = WHITE, color2 = WHITE): Card {
  return { icon, line1, line2, color1, color2 };
}

/** A transient card with a priority and a lifetime. */
interface Alert {
  kind: string;
  card: Card;
  priority: number;
  duration: number;
  shownAt: number | null;
  /** How many events a merged burst card stands for. */
  count: number;
  createdAt: number;
}

/** The region the player is in, as vane-regions reports it. */
export interface Region {
  region: string;
  owner?: string;
  own?: boolean;
  pvp?: boolean;
  may_build?: boolean;
}

/** The app's copy of the server state, fed by events. */
export interface Mirror {
  online: boolean;
  players: number | null;
  maxPlayers: number | null;
  tps: number | null;
  mspt: number | null;
  ticks: number | null;
  ticksAt: number;
  sleeping: number;
  sleepNeeded: number;
  region: Region | null;
  autostopEnd: number | null;
  /** The server that is stopping, behind a vane-velocity proxy; null on a single server. */
  autostopServer: string | null;
  busy: boolean;
  permissions: string[];
  iconTag: string | null;
  slimeChunk: boolean;
}

/** A request for the plugin's `POST /action`. */
export type Request = Record<string, unknown>;

type Data = Record<string, unknown>;

/** Same night window Minecraft uses for sleeping. */
export function isNight(ticks: number): boolean {
  const t = mod(ticks, 24000);
  return t >= 12542 && t < 23460;
}

/** Minecraft ticks as a 24-hour clock, rounded down to `step` minutes; tick 0 is 06:00. */
export function clockOf(ticks: number, step = 1): string {
  const t = mod(ticks, 24000);
  const hours = Math.floor(mod(t / 1000 + 6, 24));
  const minutes = Math.floor(Math.floor(((t % 1000) / 1000) * 60) / step) * step;
  return `${pad(hours)}:${pad(minutes)}`;
}

/** Seconds as m:ss, rounded up so a countdown never shows 0:00 early. */
export function mmss(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** The card for a region: whose it is, or that it is a safe zone. */
export function regionCard(d: Region): Card {
  let status: string;
  let color: string;
  if (d.own) [status, color] = ["YOUR LAND", GREEN];
  else if (d.pvp === false) [status, color] = ["SAFE ZONE", GREEN];
  else if (d.owner) [status, color] = ["BY " + d.owner, GREY];
  else [status, color] = ["REGION", GREY];
  return card(d.may_build ? "shield" : "shield-denied", d.region, status, WHITE, color);
}

/** Card icon name for a player's head; the skin id is optional. */
export function headIcon(player: string, skin: unknown): string {
  return `head:${player}:${typeof skin === "string" ? skin : ""}`;
}

/**
 * Turns events into screens.
 *
 * `send` is called for requests to the server (focus mode, abort autostop), `onIconChanged`
 * when the snapshot announces a new server icon.
 */
export class BarState {
  readonly m: Mirror = {
    online: true,
    players: null,
    maxPlayers: null,
    tps: null,
    mspt: null,
    ticks: null,
    ticksAt: 0,
    sleeping: 0,
    sleepNeeded: 1,
    region: null,
    autostopEnd: null,
    autostopServer: null,
    busy: false,
    permissions: [],
    iconTag: null,
    slimeChunk: false,
  };
  queue: Alert[] = [];
  current: Alert | null = null;
  held: Alert[] = [];
  focusSince = 0;
  ambientIndex = 0;
  ambientSince = 0;
  ambientId: string | null = null;
  dropped = 0;
  private recent = new Map<string, [number, number][]>();
  private now = 0;

  private readonly send: (request: Request) => void;
  private readonly onIconChanged: (tag: string | null) => void;

  constructor(send: (request: Request) => void, onIconChanged: (tag: string | null) => void = () => {}) {
    this.send = send;
    this.onIconChanged = onIconChanged;
  }

  // ------------------------------------------------------------------ events

  /** Apply one server event. */
  handle(kind: string, d: Data, now: number): void {
    this.now = now;
    const m = this.m;
    switch (kind) {
      case "snapshot":
        return this.onSnapshot(d, now);
      case "permissions.updated":
        m.permissions = strings(d.granted);
        return;
      case "player.join":
        m.online = true;
        m.players = num(d.online);
        m.maxPlayers = num(d.max);
        return this.alert("player.join", card(headIcon(str(d.player), d.head), str(d.player), "JOINED", WHITE, GREEN));
      case "player.quit":
        m.players = num(d.online);
        return this.alert("player.quit", card(headIcon(str(d.player), d.head), str(d.player), "LEFT", WHITE, GREY));
      case "world.time":
        m.ticks = num(d.ticks);
        m.ticksAt = now;
        return;
      case "bedtime.enter":
        m.sleeping = num(d.sleeping) ?? 0;
        m.sleepNeeded = num(d.needed) ?? 1;
        return this.alert("bedtime.enter",
          card("bed", str(d.player), `SLEEPS ${m.sleeping}/${m.sleepNeeded}`, WHITE, CYAN), 2);
      case "bedtime.leave":
        m.sleeping = num(d.sleeping) ?? 0;
        m.sleepNeeded = num(d.needed) ?? 1;
        return;
      case "bedtime.skip":
        m.sleeping = 0;
        if ("ticks" in d) {
          m.ticks = num(d.ticks);
          m.ticksAt = now;
        }
        return this.alert("bedtime.skip", card("sun", "GOOD MORNING", "NIGHT SKIPPED", AMBER), 3);
      case "presence.updated": {
        const busy = Boolean(d.busy);
        if (busy !== m.busy) this.applyFocus(busy, now);
        return;
      }
      case "portal.activate":
        return this.alert("portal.activate", card("portal", "> " + str(d.to), str(d.player), PURPLE), 2);
      case "portal.destroy":
        return this.alert("portal.destroy", card("portal-broken", str(d.portal), "BROKEN BY " + str(d.by), RED), 3);
      case "advancement":
        return this.onAdvancement(d);
      case "slimechunk.enter":
        m.slimeChunk = true;
        return this.alert("slimechunk.enter", card("slime", "SLIME CHUNK", "SLIMES SPAWN HERE", GREEN), 2);
      case "slimechunk.leave":
        m.slimeChunk = false;
        return;
      case "region.enter":
        if (!isRegion(d)) return;
        m.region = d;
        return this.alert("region.enter", regionCard(d));
      case "region.leave":
        m.region = null;
        return;
      case "region.visitor":
        return this.onRegionVisitor(d);
      case "server.tps": {
        m.tps = num(d.tps);
        m.mspt = num(d.mspt);
        if (m.tps !== null && m.tps < 17) {
          this.alert("server.tps",
            card("warn", `LAG ${m.tps.toFixed(1)} TPS`, `${Math.round(m.mspt ?? 0)} MSPT`, AMBER), 3);
        }
        return;
      }
      case "autostop.scheduled": {
        const remaining = num(d.remaining_s) ?? 0;
        m.autostopEnd = now + remaining;
        m.autostopServer = typeof d.server === "string" ? d.server : null;
        return this.alert("autostop.scheduled",
          card("clock-red", "SERVER EMPTY", `STOP IN ${mmss(remaining)}`, RED), CRITICAL, 3.5);
      }
      case "autostop.aborted": {
        m.autostopEnd = null;
        const how = str(d.by).startsWith("busybar:") ? "VIA BUSY BAR" : "CANCELLED";
        return this.alert("autostop.aborted", card("clock", "AUTOSTOP OFF", how, GREEN), 3);
      }
      case "server.stop":
        m.online = false;
        m.autostopEnd = null;
        // Whatever was queued happened on a server that is now gone.
        this.queue = this.queue.filter((a) => a.priority >= CRITICAL);
        this.dropped = 0;
        if (this.current !== null && this.current.priority < CRITICAL) this.current = null;
        return this.alert("server.stop", card("server-grey", "SERVER", "STOPPED", WHITE, RED), CRITICAL);
    }
  }

  private onSnapshot(d: Data, now: number): void {
    const m = this.m;
    m.online = d.online === undefined ? true : Boolean(d.online);
    m.players = num(d.players);
    m.maxPlayers = num(d.max);
    m.tps = num(d.tps);
    m.mspt = num(d.mspt);
    if ("ticks" in d) {
      m.ticks = num(d.ticks);
      m.ticksAt = now;
    }
    m.sleeping = num(d.sleeping) ?? 0;
    m.sleepNeeded = num(d.sleep_needed) ?? 1;
    m.busy = Boolean(d.busy);
    m.permissions = strings(d.permissions);
    m.slimeChunk = Boolean(d.slime_chunk);
    m.region = isRegion(d.region) ? d.region : null;
    const remaining = num(d.autostop_remaining_s);
    m.autostopEnd = remaining !== null ? now + remaining : null;
    m.autostopServer = typeof d.server === "string" ? d.server : null;
    const tag = typeof d.icon === "string" ? d.icon : null;
    if (tag !== m.iconTag) {
      m.iconTag = tag;
      this.onIconChanged(tag);
    }
  }

  private onAdvancement(d: Data): void {
    const frame = d.frame ?? "task";
    const [color, priority] = frame === "goal" ? [CYAN, 2] : frame === "challenge" ? [PURPLE, 3] : [GREEN, 1];
    const count = num(d.count) ?? 1;
    const title = count === 1 ? str(d.title) : `${count} ADVANCEMENTS`;
    this.alert("advancement", card(headIcon(str(d.player), d.head), title, str(d.player), color), priority, undefined, count);
  }

  private onRegionVisitor(d: Data): void {
    const visitors = strings(d.visitors);
    const names = visitors.length > 0 ? visitors : ["?"];
    const count = num(d.count) ?? 1;
    const where = "IN " + str(d.region);
    let c: Card;
    if (count === 1) c = card(headIcon(names[0], d.head), names[0], where, WHITE, AMBER);
    else if (count <= 3) c = card(headIcon(names[0], d.head), `${names[0]} +${count - 1}`, where, WHITE, AMBER);
    else c = card("shield-denied", `${count} VISITORS`, where, AMBER);
    this.alert("region.visitor", c, 2, undefined, count);
  }

  // ------------------------------------------------------------------ alerts

  /**
   * Queue a card, or hold it while focus mode is on and it is not critical. More than
   * BURST_THRESHOLD non-critical alerts of one kind within BURST_WINDOW fold into a single
   * card that counts up while the burst lasts.
   */
  alert(kind: string, c: Card, priority = 1, duration?: number, count = 1): void {
    const now = this.now;
    const a: Alert = {
      kind,
      card: c,
      priority,
      duration: duration ?? (priority >= CRITICAL ? 5 : ALERT_SECONDS),
      shownAt: null,
      count,
      createdAt: now,
    };
    if (this.m.busy && priority < CRITICAL) {
      this.held.push(a);
      return;
    }
    if (priority < CRITICAL && this.foldIntoBurst(a, now)) return;
    this.enqueue(a);
  }

  /** Merge `a` into a burst card of its kind; false while it is still a single alert. */
  private foldIntoBurst(a: Alert, now: number): boolean {
    const recent = (this.recent.get(a.kind) ?? []).filter(([t]) => now - t <= BURST_WINDOW);
    recent.push([now, a.count]);
    this.recent.set(a.kind, recent);
    const burst = a.kind + ".burst";
    let summary = this.alerts().find((q) => q.kind === burst);
    if (summary === undefined && recent.length <= BURST_THRESHOLD) return false;
    if (summary !== undefined) {
      summary.count += a.count;
      summary.priority = Math.max(summary.priority, a.priority);
    } else {
      // Start with everything in the window, and drop the single alerts it replaces.
      this.queue = this.queue.filter((q) => q.kind !== a.kind);
      if (this.current !== null && this.current.kind === a.kind) this.current = null;
      summary = {
        kind: burst,
        card: a.card,
        priority: a.priority,
        duration: ALERT_SECONDS,
        shownAt: null,
        count: recent.reduce((sum, [, n]) => sum + n, 0),
        createdAt: now,
      };
      this.enqueue(summary);
    }
    summary.card = this.summaryCard(a.kind, summary.count, a.card);
    // Keep it up while the burst goes on.
    if (summary.shownAt !== null) summary.duration = now - summary.shownAt + ALERT_SECONDS;
    return true;
  }

  /** The counting card for a burst of `kind`; `last` is the newest single card. */
  private summaryCard(kind: string, count: number, last: Card): Card {
    const m = this.m;
    const online = m.players !== null ? `ONLINE ${m.players}/${m.maxPlayers}` : "";
    switch (kind) {
      case "player.join":
        return card("server", `${count} JOINED`, online, GREEN);
      case "player.quit":
        return card("server", `${count} LEFT`, online, GREY);
      case "advancement":
        return card("server", `${count} ADVANCEMENTS`, "LAST " + last.line2, last.color1);
      case "bedtime.enter":
        return card("bed", `${count} IN BED`, last.line2, WHITE, CYAN);
      case "region.visitor":
        return card("shield-denied", `${count} VISITORS`, last.line2, AMBER);
    }
    return card(last.icon, `${count}X ${last.line1}`, last.line2, last.color1, last.color2);
  }

  private enqueue(a: Alert): void {
    if (this.current === null || a.priority > this.current.priority) {
      if (this.current !== null) {
        this.current.shownAt = null;
        this.queue.unshift(this.current);
      }
      this.current = a;
    } else {
      const index = this.queue.findIndex((q) => q.priority < a.priority);
      this.queue.splice(index < 0 ? this.queue.length : index, 0, a);
    }
    // The queue is sorted by priority, so the tail holds the least important, newest alerts.
    while (this.queue.length > MAX_QUEUE) {
      let victim = -1;
      for (let i = this.queue.length - 1; i >= 0; i--) {
        if (this.queue[i].priority < CRITICAL) {
          victim = i;
          break;
        }
      }
      if (victim < 0) break;
      this.dropped += this.queue[victim].count;
      this.queue.splice(victim, 1);
    }
  }

  private currentAlert(now: number): Alert | null {
    const cur = this.current;
    if (cur !== null && cur.shownAt !== null && now - cur.shownAt > cur.duration) {
      this.current = null;
      this.ambientSince = now;
    }
    while (this.current === null && this.queue.length > 0) {
      const candidate = this.queue.shift() as Alert;
      if (candidate.priority < CRITICAL && now - candidate.createdAt > MAX_WAIT_SECONDS) {
        this.dropped += candidate.count;
        continue;
      }
      this.current = candidate;
    }
    if (this.current === null && this.dropped > 0 && !this.m.busy) {
      const skipped = this.dropped;
      this.dropped = 0;
      this.current = {
        kind: "overflow",
        card: card("warn", `+${skipped} MORE`, "ALERTS SKIPPED", AMBER),
        priority: 1,
        duration: ALERT_SECONDS,
        shownAt: null,
        count: 1,
        createdAt: now,
      };
    }
    if (this.current !== null && this.current.shownAt === null) this.current.shownAt = now;
    return this.current;
  }

  private alerts(): Alert[] {
    return this.current !== null ? [this.current, ...this.queue] : this.queue;
  }

  /** Whether an alert that will still be shown uses the face of skin `skin`. */
  needsFace(skin: string): boolean {
    return this.alerts().some((a) => a.card.icon.endsWith(":" + skin));
  }

  // ------------------------------------------------------------------ screens

  /** Idle screens, in rotation order. Some states pin a single screen. */
  ambientIds(now: number): string[] {
    const m = this.m;
    if (!m.online) return ["offline"];
    if (m.autostopEnd !== null) return ["autostop"];
    if (m.busy) return ["focus"];
    const ids: string[] = [];
    if (m.players !== null) ids.push("players");
    if (m.ticks !== null) {
      ids.push("world");
      if (m.sleeping > 0 && isNight(this.ticks(now))) ids.push("bedtime");
    }
    if (m.slimeChunk) ids.push("slime");
    if (m.region !== null) ids.push("region");
    return ids.length > 0 ? ids : ["players"];
  }

  private ticks(now: number): number {
    return (this.m.ticks ?? 0) + (now - this.m.ticksAt) * TICKS_PER_SECOND;
  }

  ambientCard(screen: string, now: number): Card {
    const m = this.m;
    switch (screen) {
      case "players": {
        if (m.players === null) return card("server-grey", "CONNECTING", "", GREY);
        const count = `${m.players}/${m.maxPlayers}`;
        // No permission for server performance: spend both lines on the count.
        if (m.tps === null) return card("server", "ONLINE", count, WHITE, GREEN);
        const tpsColor = m.tps >= 18 ? GREEN : m.tps >= 15 ? AMBER : RED;
        return card("server", `ONLINE ${count}`, `TPS ${m.tps.toFixed(1)}`, WHITE, tpsColor);
      }
      case "world": {
        const t = this.ticks(now);
        const night = isNight(t);
        // Ten-minute steps: an in-game minute is under a second, too often to redraw the Bar.
        return card(night ? "moon" : "sun", `TIME ${clockOf(t, 10)}`, night ? "NIGHT" : "DAY", WHITE,
          night ? CYAN : AMBER);
      }
      case "bedtime": {
        const left = m.sleepNeeded - m.sleeping;
        return card("bed", `ZZZ ${m.sleeping}/${m.sleepNeeded}`, left <= 0 ? "SKIPPING..." : `NEED ${left} MORE`, CYAN);
      }
      case "slime":
        return card("slime", "SLIME CHUNK", "YOU'RE IN ONE", GREEN, GREY);
      case "region":
        if (m.region !== null) return regionCard(m.region);
        break;
      case "autostop": {
        const remaining = (m.autostopEnd ?? now) - now;
        const canAbort = m.permissions.includes("action.autostop_abort");
        return card("clock-red", `STOP IN ${mmss(remaining)}`, canAbort ? "OK = ABORT" : "SERVER EMPTY", RED);
      }
      case "focus": {
        const left = FOCUS_SECONDS - (now - this.focusSince);
        return card("busy", left > 0 ? `FOCUS ${mmss(left)}` : "BREAK TIME",
          this.held.length > 0 ? `${this.held.length} HELD` : "MC MUTED", RED, GREY);
      }
    }
    return card("server-grey", "SERVER OFF", "WAITING...", GREY, GREY);
  }

  /** The card to show now. */
  frame(now: number): Card {
    const alert = this.currentAlert(now);
    if (alert !== null) return alert.card;
    const ids = this.ambientIds(now);
    if (now - this.ambientSince > ROTATE_SECONDS) {
      this.ambientIndex += 1;
      this.ambientSince = now;
    }
    const screen = ids[mod(this.ambientIndex, ids.length)];
    if (screen !== this.ambientId) {
      this.ambientId = screen;
      this.ambientSince = now;
    }
    return this.ambientCard(screen, now);
  }

  // ------------------------------------------------------------------ inputs

  /** OK aborts a pending autostop when allowed, otherwise dismisses the alert. */
  pressOk(now: number): void {
    if (this.m.autostopEnd !== null && this.m.permissions.includes("action.autostop_abort")) {
      const request: Request = { type: "action.invoke", action: "autostop.abort" };
      // Behind a proxy, name the server, since several may be stopping at once.
      if (this.m.autostopServer !== null) request.server = this.m.autostopServer;
      this.send(request);
    } else {
      this.pressBack(now);
    }
  }

  /** Dismiss the current alert. */
  pressBack(now: number): void {
    if (this.current !== null) {
      this.current = null;
      this.ambientSince = now;
    }
  }

  /** Flip through the idle screens. */
  turnWheel(delta: number, now: number): void {
    if (this.current === null) {
      this.ambientIndex += delta;
      this.ambientSince = now;
      this.ambientId = null;
    }
  }

  /** Change focus mode from the Bar and report it to the server. */
  setFocus(busy: boolean, now: number): void {
    if (busy === this.m.busy) return;
    this.applyFocus(busy, now);
    if (this.m.permissions.includes("action.presence")) this.send({ type: "presence.set", busy });
  }

  private applyFocus(busy: boolean, now: number): void {
    this.now = now;
    this.m.busy = busy;
    this.ambientSince = now;
    if (busy) {
      this.focusSince = now;
      this.held = [];
      if (this.current !== null && this.current.priority < CRITICAL) this.current = null;
      this.queue = this.queue.filter((q) => q.priority >= CRITICAL);
    } else if (this.held.length > 0) {
      const count = this.held.length;
      const last = this.held[this.held.length - 1];
      this.held = [];
      this.alert("focus.digest", card("busy", `${count} WHILE BUSY`, `LAST ${last.card.line1}`, AMBER), 2, 5);
    }
  }
}

function isRegion(v: unknown): v is Region {
  return typeof v === "object" && v !== null && typeof (v as Region).region === "string";
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function pad(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

function num(v: unknown): number | null {
  return typeof v === "number" && isFinite(v) ? v : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v === undefined || v === null ? "" : String(v);
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
}
