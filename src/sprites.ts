/**
 * Pixel art from the barmc bridge: 12x12 icons as palette rows, `.` for transparent.
 * They become XPM2 bitmaps on the fly, so nothing is packaged as an image file.
 */

export const WHITE = "#f3efe4";
export const GREEN = "#6fe06b";
export const RED = "#ff4f45";
export const AMBER = "#ffb03a";
export const CYAN = "#58d4ff";
export const PURPLE = "#b67dff";
export const GREY = "#7d7f82";

/** A bitmap as one character per pixel; `.` is always transparent. */
export interface Sprite {
  palette: Record<string, string>;
  rows: string[];
}

export const ICONS: Record<string, Sprite> = {
  grass: {
    palette: { g: "#5cb83a", G: "#93e05f", d: "#8a5a2b", D: "#65401c" },
    rows: ["gggggggggggg", "gggggggggggg", "gGgggGggGggg", "dgdddgdgdddg", "dddddddddddd", "ddDddddddDdd",
      "dddddDdddddd", "dddddddddddd", "dDdddddddDdd", "ddddddDddddd", "dddddddddddd", "dddddddddddd"],
  },
  head: {
    palette: { h: "#5a3a1c", s: "#e0a97a", w: "#ffffff", b: "#3c5fd6", n: "#b77a52", m: "#6b3b24" },
    rows: ["hhhhhhhhhhhh", "hhhhhhhhhhhh", "hssssssssssh", "ssssssssssss", "ssssssssssss", "swbssssssbws",
      "swbssssssbws", "sssssnnsssss", "sssmssssmsss", "sssmmmmmmsss", "ssssssssssss", "ssssssssssss"],
  },
  bed: {
    palette: { "#": "#9a6a3a", o: "#f4f1ea", r: "#d8363a" },
    rows: ["............", "............", "#...........", "#...........", "#.oo........", "#.oorrrrrrrr",
      "#rrrrrrrrrrr", "#rrrrrrrrrrr", "############", "#..........#", "#..........#", "............"],
  },
  sun: {
    palette: { y: "#ffcc3a" },
    rows: ["y....y....y.", ".y.......y..", "...yyyyy....", "..yyyyyyy...", "..yyyyyyy...", "yyyyyyyyyyy.",
      "..yyyyyyy...", "..yyyyyyy...", "...yyyyy....", ".y.......y..", "y....y....y.", "............"],
  },
  moon: {
    palette: { w: "#dfe6ff", s: "#8fa0d8" },
    rows: ["...wwww.....", ".wwww.....s.", ".www........", "www.........", "www......s..", "www.........",
      "www.........", "wwww........", ".wwww.......", ".wwwwww.....", "...wwwwww...", "............"],
  },
  clock: {
    palette: { y: "#ffb03a", w: "#f3efe4" },
    rows: ["...yyyyyy...", "..y......y..", ".y...w....y.", "y....w.....y", "y....w.....y", "y....wwww..y",
      "y..........y", "y..........y", ".y........y.", "..y......y..", "...yyyyyy...", "............"],
  },
  warn: {
    palette: { y: "#ffb03a", k: "#1a1206" },
    rows: [".....yy.....", "....yyyy....", "....ykky....", "...yykkyy...", "...yykkyy...", "..yyykkyyy..",
      "..yyykkyyy..", ".yyyyyyyyyy.", ".yyyykkyyyy.", "yyyyyyyyyyyy", "............", "............"],
  },
  shield: {
    palette: { b: "#2d6e32", w: "#57c95f" },
    rows: [".bbbbbbbbbb.", ".bwwwwwwwwb.", ".bwwwwwwwwb.", ".bwwwwwwwwb.", ".bwwwwwwwwb.", ".bwwwwwwwwb.",
      "..bwwwwwwb..", "..bwwwwwwb..", "...bwwwwb...", "....bwwb....", ".....bb.....", "............"],
  },
  busy: {
    palette: { r: "#e8322a", w: "#ffffff" },
    rows: ["....rrrr....", "..rrrrrrrr..", ".rrrrrrrrrr.", ".rrrrrrrrrr.", "rrrrrrrrrrrr", "rwwwwwwwwwwr",
      "rwwwwwwwwwwr", "rrrrrrrrrrrr", ".rrrrrrrrrr.", ".rrrrrrrrrr.", "..rrrrrrrr..", "....rrrr...."],
  },
  slime: {
    palette: { o: "#3f8f2e", g: "#6fcf4f", G: "#9be878", k: "#1f3a17" },
    rows: ["............", ".oooooooooo.", ".oGGggggggo.", ".oGgggggggo.", ".ogkkggkkgo.", ".ogkkggkkgo.",
      ".oggggggggo.", ".oggggggggo.", ".ogggkkgggo.", ".oggggggggo.", ".oooooooooo.", "............"],
  },
  portal: {
    palette: { k: "#2a1450", p: "#9150ff", P: "#c9a0ff", d: "#5b22c4" },
    rows: [".kkkkkkkkkk.", ".kpPdpPpdpk.", ".kdppPdpPpk.", ".kPpdpPdppk.", ".kpPdpdPpdk.", ".kdpPpPdpPk.",
      ".kpdPdppPdk.", ".kPpdpPdpPk.", ".kdPpdPpdpk.", ".kpdPpdPpdk.", ".kPpdPpdpPk.", ".kkkkkkkkkk."],
  },
};

/** Palette overrides for icon variants, named `<icon>-<variant>`. */
export const VARIANTS: Record<string, Record<string, string>> = {
  "shield-denied": { w: "#ff5a4f", b: "#7a1f1a" },
  "grass-grey": { g: "#555555", G: "#666666", d: "#3a3a3a", D: "#2e2e2e" },
  "portal-broken": { k: "#7a1d18", p: "#3b2a2a", P: "#1a1a1a", d: "#1a1a1a" },
  "clock-red": { y: "#ff4f45" },
};

const HAIR = ["#5a3a1c", "#2a1b0e", "#c9a24a", "#8a2f1c", "#1d1d1d", "#d9cfbd", "#6b4a8a"];

/** A stable hair colour for a player name, so generic heads tell players apart. */
export function hairFor(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return HAIR[sum % HAIR.length];
}

/** Icon `name` with its palette overridden by `overrides`. */
export function iconSprite(name: string, overrides?: Record<string, string>): Sprite {
  const base = ICONS[name];
  return overrides ? { palette: { ...base.palette, ...overrides }, rows: base.rows } : base;
}
