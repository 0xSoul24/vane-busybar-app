/**
 * A card as draw elements: the icon on the left edge, two lines of text beside it in the
 * `small` font. Lines too long for the room scroll on the device itself, so a card is only
 * redrawn when its content changes.
 */

import { column, generateXpm2, render, row, textWidth, type Node } from "@busy-app/busy-lib";
import type { Sprite } from "./sprites";
import type { Card } from "./state";

const WIDTH = 72;
const HEIGHT = 16;
/** Scroll speed in pixels per minute, as in busylib's own notifications. */
const SCROLL_RATE = 1200;

/** Ids of every element a card is drawn with. */
export const ELEMENT_IDS = ["icon", "line1", "line2"];

/** Text elements take printable ASCII only. */
export function displayText(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, "?");
}

function line(id: string, text: string, color: string, room: number): Node {
  const shown = displayText(text);
  const scrolls = textWidth(shown, "small") > room;
  return {
    type: "text",
    id,
    // An empty line is still sent, as a space, so it replaces the previous one.
    text: shown || " ",
    font: "small",
    color: color.toUpperCase() + "FF",
    ...(scrolls ? { width: room, scroll_rate: SCROLL_RATE } : {}),
  };
}

/**
 * The draw elements for `card` with its resolved icon. A 12px icon sits 1px in; a 16px player
 * face starts at the edge, and the text moves right to make room.
 */
export function cardElements(card: Card, icon: Sprite) {
  const size = icon.rows.length;
  const inset = size <= 12 ? 1 : 0;
  const room = WIDTH - inset - size - 2;
  return render(
    row({ width: WIDTH, height: HEIGHT, align: "center", gap: 2, padding: { left: inset } }, [
      {
        type: "xpmbitmap",
        id: "icon",
        data: generateXpm2({ palette: { ".": "none", ...icon.palette }, grid: icon.rows }),
        width: size,
        height: size,
      },
      column({ width: room, height: HEIGHT, justify: "between" }, [
        line("line1", card.line1, card.color1, room),
        line("line2", card.line2, card.color2, room),
      ]),
    ]),
  );
}
