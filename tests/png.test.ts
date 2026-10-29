import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Library } from "../src/icons";
import { decodePng, pngSprite } from "../src/png";

// Written by Pillow, along with the RGBA bytes Pillow decodes each one to.
const fixture = (name: string) => new Uint8Array(readFileSync(`${import.meta.dir}/fixtures/${name}.png`));
const expected: Record<string, number[]> = JSON.parse(readFileSync(`${import.meta.dir}/fixtures/expected.json`, "utf8"));

test.each(Object.keys(expected))("decodes %s like Pillow", (name) => {
  const image = decodePng(fixture(name));
  expect([image.width, image.height]).toEqual([8, 8]);
  expect(Array.from(image.data)).toEqual(expected[name]);
});

test("decodes a 64x64 server icon", () => {
  const image = decodePng(fixture("icon64"));
  const at = (x: number, y: number) => Array.from(image.data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));
  expect(at(10, 20)).toEqual([40, 175, 128, 255]);
  expect(at(63, 63)).toEqual([252, 3, 128, 255]);
  expect(at(2, 5)[3]).toBe(0);
});

test("rejects damaged and oversized images", () => {
  const png = fixture("rgba8");
  expect(() => decodePng(png.slice(0, 40))).toThrow();
  expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow("not a PNG");
  expect(() => decodePng(png.slice(0, 8))).toThrow("without IHDR");
  const huge = png.slice();
  huge[16] = 0x10; // IHDR width 4096
  expect(() => decodePng(huge)).toThrow("too large");
});

test("shrinks the server icon to 12x12 with transparent edges and at most 31 colours", () => {
  const sprite = pngSprite(fixture("icon64"), 12);
  expect(sprite.rows.length).toBe(12);
  expect(sprite.rows.every((row) => row.length === 12)).toBe(true);
  expect(sprite.rows.every((row) => row[0] === ".")).toBe(true); // x < 4 is transparent: < half alpha
  expect(sprite.rows[0][1]).not.toBe(".");
  expect(Object.keys(sprite.palette).length).toBeLessThanOrEqual(31);
  for (const row of sprite.rows) for (const c of row) expect(c === "." || c in sprite.palette).toBe(true);
});

test("an image with few colours keeps them exactly", () => {
  const image = decodePng(fixture("palette"));
  const sprite = pngSprite(fixture("palette"), 8);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const o = (y * 8 + x) * 4;
      const hex = "#" + Array.from(image.data.subarray(o, o + 3), (v) => v.toString(16).padStart(2, "0")).join("");
      expect(sprite.palette[sprite.rows[y][x]]).toBe(hex);
    }
  }
});

test("faces double to 16x16 and fall back to a generic head until fetched", () => {
  const library = new Library();
  expect(library.resolve("head:Bex:abc").rows.length).toBe(12);
  const before = library.version;
  library.addFace("abc", fixture("rgba8"));
  expect(library.version).toBe(before + 1);
  const face = library.resolve("head:Bex:abc");
  expect([face.rows.length, face.rows[0].length]).toEqual([16, 16]);
  expect(library.resolve("head:Bex:other").rows.length).toBe(12);
});

test("keeps a bounded number of faces", () => {
  const library = new Library();
  for (let i = 0; i < 20; i++) library.addFace(`skin${i}`, fixture("rgba8"));
  expect(library.hasFace("skin0")).toBe(false);
  expect(library.hasFace("skin19")).toBe(true);
});

test("server icon falls back to grass and greys out while offline", () => {
  const library = new Library();
  expect(library.resolve("server").palette.g).toBe("#5cb83a");
  expect(library.resolve("server-grey").palette.g).toBe("#555555");
  library.setServerIcon(fixture("icon64"));
  const grey = library.resolve("server-grey");
  for (const color of Object.values(grey.palette)) expect(color.slice(1, 3)).toBe(color.slice(3, 5));
});
