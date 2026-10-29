// After the barmc bridge's tests/test_display.py.
import { expect, test } from "bun:test";
import { registerFontMaps } from "@busy-app/busy-lib";
import { small } from "@busy-app/busy-lib/fonts";
import { Library } from "../src/icons";
import { cardElements, displayText, ELEMENT_IDS } from "../src/layout";
import { card } from "../src/state";

// The app build bundles the map for every literal font; here it is registered by hand.
registerFontMaps(small);

const library = new Library();
const elements = (c: ReturnType<typeof card>) =>
  cardElements(c, library.resolve(c.icon)) as unknown as Record<string, unknown>[];

test("draws the icon and two lines, always as the same three elements", () => {
  const out = elements(card("bed", "ALEX", "", "#f3efe4", "#58d4ff"));
  expect(out.map((e) => e.id)).toEqual(ELEMENT_IDS);
  expect(out[0]).toMatchObject({ type: "xpmbitmap", x: 1, width: 12, height: 12 });
  expect(String(out[0].data).startsWith("! XPM2\n12 12 4 1\n. c none\n")).toBe(true);
  expect(out[1]).toMatchObject({ type: "text", text: "ALEX", font: "small", color: "#F3EFE4FF", x: 15 });
  // An empty second line is sent as a space, so it replaces the previous one.
  expect(out[2]).toMatchObject({ text: " ", color: "#58D4FFFF" });
});

test("long lines scroll within the room beside the icon", () => {
  const out = elements(card("server", "ONLINE 12/20", "A VERY LONG REGION NAME THAT DOES NOT FIT"));
  expect(out[1].scroll_rate).toBeUndefined();
  expect(out[2]).toMatchObject({ width: 57, scroll_rate: 1200 });
});

test("face cards move the text right", () => {
  library.addFace("abc", new Uint8Array(require("node:fs").readFileSync(`${import.meta.dir}/fixtures/rgba8.png`)));
  const out = elements(card("head:Bex:abc", "Bex", "JOINED"));
  expect(out[0]).toMatchObject({ x: 0, width: 16, height: 16 });
  expect(out[1]).toMatchObject({ x: 18 });
});

test("text is reduced to printable ASCII", () => {
  expect(displayText("Zoë 🐝\t!")).toBe("Zo? ???!");
});
