import { expect, test } from "bun:test";
import { parseEvents } from "../src/sse";

test("parses events, skipping comments and keep-alives", () => {
  const text = 'id: 1\nevent: snapshot\ndata: {"online":true}\n\n: ping\n\nevent: world.time\ndata: {"ticks":6000}\n\n';
  expect(parseEvents(text)).toEqual([
    { kind: "snapshot", data: { online: true } },
    { kind: "world.time", data: { ticks: 6000 } },
  ]);
});

test("accepts CRLF line ends and non-ASCII text", () => {
  expect(parseEvents('event: player.join\r\ndata: {"player":"Zoë 🐝"}\r\n\r\n'))
    .toEqual([{ kind: "player.join", data: { player: "Zoë 🐝" } }]);
});

test("joins multi-line data and defaults to message", () => {
  expect(parseEvents('data: {"a":\ndata: 1}\n\n')).toEqual([{ kind: "message", data: { a: 1 } }]);
});

test("drops invalid JSON and non-object data without stopping", () => {
  expect(parseEvents("event: x\ndata: {nope\n\nevent: y\ndata: [1]\n\nevent: z\ndata: {}\n\n"))
    .toEqual([{ kind: "z", data: {} }]);
});

test("ignores an event cut off at the end of the text", () => {
  expect(parseEvents('event: a\ndata: {}\n\nevent: b\ndata: {"half"')).toEqual([{ kind: "a", data: {} }]);
  expect(parseEvents("")).toEqual([]);
});
