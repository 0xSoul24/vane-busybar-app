/**
 * Draws cards on the Bar. Only elements whose content changed are sent, at most one draw is in
 * flight, and a card that arrives meanwhile replaces any other waiting one.
 */

import { device } from "@shared/device";
import type { Library } from "./icons";
import { cardElements, ELEMENT_IDS } from "./layout";
import type { Card } from "./state";

/** After a failed draw, wait this long before trying again, then resend everything. */
const RETRY_MS = 5000;

export class Screen {
  /** What the Bar shows, by element id, as last sent. */
  private shown = new Map<string, string>();
  private lastKey = "";
  private waiting: Card | null = null;
  private busy = false;
  private retryAt = 0;
  private lastError = "";
  private closed = false;

  private readonly app: string;
  private readonly library: Library;

  constructor(app: string, library: Library) {
    this.app = app;
    this.library = library;
  }

  /** Shows `card`, unless it is already on screen. */
  show(card: Card): void {
    if (this.closed) return;
    const key = this.keyOf(card);
    if (key === this.lastKey) return;
    this.waiting = card;
    this.pump();
  }

  /** Removes everything this app drew, and draws nothing after. */
  async close(): Promise<void> {
    this.closed = true;
    this.waiting = null;
    await device.DisplayClear({ application_name: this.app, element_ids: ELEMENT_IDS });
  }

  private keyOf(card: Card): string {
    return [card.icon, card.line1, card.line2, card.color1, card.color2, this.library.version].join("\n");
  }

  private pump(): void {
    if (this.busy || this.waiting === null || this.closed || Date.now() < this.retryAt) return;
    const card = this.waiting;
    this.waiting = null;
    const key = this.keyOf(card);
    const changed = [];
    const next = new Map<string, string>();
    for (const element of cardElements(card, this.library.resolve(card.icon))) {
      const json = JSON.stringify(element);
      next.set(element.id, json);
      if (this.shown.get(element.id) !== json) changed.push(element);
    }
    if (changed.length === 0) {
      this.lastKey = key;
      return;
    }
    this.busy = true;
    void device
      .DisplayDraw({ application_name: this.app, priority: 50, elements: changed })
      .then(() => {
        this.shown = next;
        this.lastKey = key;
        this.lastError = "";
      })
      .catch((err: unknown) => {
        // Another app (the BUSY timer draws at priority 90) may hold the screen; resend it all later.
        const message = err instanceof Error ? err.message : String(err);
        if (message !== this.lastError) console.error(`vane-busybar: could not draw: ${message}`);
        this.lastError = message;
        this.shown.clear();
        this.lastKey = "";
        this.retryAt = Date.now() + RETRY_MS;
        if (this.waiting === null) this.waiting = card;
      })
      .then(() => {
        this.busy = false;
        this.pump();
      });
  }
}
