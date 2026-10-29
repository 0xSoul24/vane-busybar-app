/** Card icons: sprite names, the server icon and player faces, resolved to bitmaps. */

import { scaleGrid } from "@busy-app/busy-lib";
import { pngSprite } from "./png";
import { hairFor, iconSprite, VARIANTS, type Sprite } from "./sprites";

const SIZE = 12;
/**
 * localStorage key of the last server icon decoded, with its ETag. Decoding a 64x64 icon takes
 * the Bar's interpreter a second or two, so it is only done when the icon changes.
 */
const ICON_KEY = "server-icon";
/** Faces kept at once. Each is an 8x8 sprite; older ones are fetched again when needed. */
const MAX_FACES = 16;

/**
 * Images that arrive from the server at runtime: the server icon and player faces.
 * `version` changes whenever one does, so the display knows to redraw.
 */
export class Library {
  serverIcon: Sprite | null = null;
  /** Skin id to 8x8 face, oldest first. */
  private faces = new Map<string, Sprite>();
  version = 0;

  hasFace(skin: string): boolean {
    return this.faces.has(skin);
  }

  /** Uses the cached server icon if it is the one tagged `tag`; false when it has to be fetched. */
  useCachedServerIcon(tag: string): boolean {
    try {
      const cached = JSON.parse(localStorage.getItem(ICON_KEY) ?? "null") as { tag?: string; sprite?: Sprite } | null;
      if (cached?.tag !== tag || !cached.sprite) return false;
      this.serverIcon = cached.sprite;
      this.version++;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Stores the server icon PNG tagged `tag`, or forgets the icon for null. Throws if the PNG
   * cannot be decoded.
   */
  setServerIcon(png: Uint8Array | null, tag: string | null = null): void {
    this.serverIcon = png !== null ? pngSprite(png, SIZE) : null;
    this.version++;
    if (this.serverIcon === null || tag === null) return;
    try {
      localStorage.setItem(ICON_KEY, JSON.stringify({ tag, sprite: this.serverIcon }));
    } catch {
      // Without storage the icon is decoded again next time.
    }
  }

  /** Stores a player's 8x8 face PNG. Throws if it cannot be decoded. */
  addFace(skin: string, png: Uint8Array): void {
    const face = pngSprite(png, 8);
    this.faces.delete(skin);
    this.faces.set(skin, face);
    if (this.faces.size > MAX_FACES) this.faces.delete(this.faces.keys().next().value as string);
    this.version++;
  }

  /**
   * The bitmap for a card icon name such as `bed`, `shield-denied`, `server-grey` or
   * `head:<player>:<skin id>`. Most icons are 12x12; a known player face is 16x16.
   */
  resolve(name: string): Sprite {
    if (name.startsWith("head:")) {
      const rest = name.slice(5);
      const colon = rest.indexOf(":");
      const player = colon < 0 ? rest : rest.slice(0, colon);
      const skin = colon < 0 ? "" : rest.slice(colon + 1);
      const face = skin !== "" ? this.faces.get(skin) : undefined;
      if (face !== undefined) return { palette: face.palette, rows: scaleGrid(face.rows, 2) };
      return iconSprite("head", { h: hairFor(player) });
    }
    if (name === "server" || name === "server-grey") {
      const grey = name === "server-grey";
      if (this.serverIcon === null) return iconSprite("grass", grey ? VARIANTS["grass-grey"] : undefined);
      return grey ? greyed(this.serverIcon) : this.serverIcon;
    }
    if (name in VARIANTS) return iconSprite(name.slice(0, name.indexOf("-")), VARIANTS[name]);
    return iconSprite(name);
  }
}

/** A dimmed greyscale copy, used while the server is stopped. */
function greyed(sprite: Sprite): Sprite {
  const palette: Record<string, string> = {};
  for (const symbol in sprite.palette) {
    const c = parseInt(sprite.palette[symbol].slice(1), 16);
    const level = Math.round((0.3 * (c >> 16) + 0.59 * ((c >> 8) & 0xff) + 0.11 * (c & 0xff)) * 0.45);
    const hex = (level | 0x100).toString(16).slice(1);
    palette[symbol] = "#" + hex + hex + hex;
  }
  return { palette, rows: sprite.rows };
}
