// Ported from the barmc bridge's tests/test_state.py.
import { expect, test } from "bun:test";
import { PURPLE } from "../src/sprites";
import { BarState, clockOf, CRITICAL, regionCard, type Card, type Request } from "../src/state";

function make(permissions = ["receive.players", "action.presence"]) {
  const sent: Request[] = [];
  const icons: (string | null)[] = [];
  const s = new BarState((r) => sent.push(r), (tag) => icons.push(tag));
  s.handle("snapshot", {
    online: true, players: 3, max: 20, tps: 19.9, mspt: 21.0, ticks: 6000, sleeping: 0, sleep_needed: 2,
    busy: false, permissions, icon: '"abc"',
  }, 0);
  return { s, sent, icons };
}

/** The card for `now`, and what it is: `alert <kind>` or the idle screen's id. */
function frame(s: BarState, now: number): [Card, string] {
  const card = s.frame(now);
  return [card, s.current !== null ? `alert ${s.current.kind}` : (s.ambientId as string)];
}

const label = (s: BarState, now: number) => frame(s, now)[1];

function quit(s: BarState, name: string, online: number, now: number) {
  s.handle("player.quit", { player: name, online, max: 20, head: "skin" + name }, now);
}

test("snapshot shows players and announces icon", () => {
  const { s, icons } = make();
  const [card, l] = frame(s, 0);
  expect(l).toBe("players");
  expect([card.icon, card.line1, card.line2]).toEqual(["server", "ONLINE 3/20", "TPS 19.9"]);
  expect(icons).toEqual(['"abc"']);
});

test("higher priority alert interrupts and old one resumes", () => {
  const { s } = make();
  s.handle("player.join", { player: "Bex", online: 4, max: 20 }, 1);
  expect(label(s, 1)).toBe("alert player.join");
  s.handle("portal.destroy", { portal: "Base", by: "Otto" }, 1.5);
  expect(label(s, 1.5)).toBe("alert portal.destroy");
  expect(label(s, 10)).toBe("alert player.join");
});

test("focus holds non-critical alerts and summarises them", () => {
  const { s, sent } = make();
  s.setFocus(true, 1);
  expect(sent).toEqual([{ type: "presence.set", busy: true }]);
  s.handle("player.join", { player: "Bex", online: 4, max: 20 }, 2);
  expect(label(s, 2)).toBe("focus");
  s.handle("autostop.scheduled", { remaining_s: 30 }, 3);
  expect(frame(s, 3)[0].line1).toBe("SERVER EMPTY");
  s.setFocus(false, 20);
  const [card, l] = frame(s, 20);
  expect(l).toBe("alert focus.digest");
  expect(card.line1).toBe("1 WHILE BUSY");
});

test("focus is not sent without permission", () => {
  const { s, sent } = make([]);
  s.setFocus(true, 1);
  expect(sent).toEqual([]);
  expect(s.m.busy).toBe(true);
});

test("presence from the server switches focus without echoing it back", () => {
  const { s, sent } = make();
  s.handle("presence.updated", { busy: true }, 1);
  expect(s.m.busy).toBe(true);
  expect(label(s, 1)).toBe("focus");
  expect(sent).toEqual([]);
});

test("ok aborts autostop only with permission", () => {
  let { s, sent } = make();
  s.handle("autostop.scheduled", { remaining_s: 30 }, 0);
  s.frame(0); // the alert's lifetime starts when it is first shown
  expect(frame(s, 10)[0].line2).toBe("SERVER EMPTY");
  s.pressOk(10);
  expect(sent).toEqual([]);

  ({ s, sent } = make(["action.autostop_abort"]));
  s.handle("autostop.scheduled", { remaining_s: 30 }, 0);
  s.frame(0);
  const [card, l] = frame(s, 10);
  expect([l, card.line1, card.line2]).toEqual(["autostop", "STOP IN 0:20", "OK = ABORT"]);
  s.pressOk(10);
  expect(sent).toEqual([{ type: "action.invoke", action: "autostop.abort" }]);
});

test("server stop pins offline screen", () => {
  const { s } = make();
  s.handle("server.stop", { reason: "shutdown" }, 0);
  expect(frame(s, 0)[0].line2).toBe("STOPPED");
  expect(label(s, 10)).toBe("offline");
});

test("players screen without tps permission and before snapshot", () => {
  const s = new BarState(() => {});
  expect(s.frame(0).line1).toBe("CONNECTING");
  s.handle("snapshot", { players: 2, max: 20, permissions: [] }, 0);
  const card = s.frame(0);
  expect([card.line1, card.line2]).toEqual(["ONLINE", "2/20"]);
});

test("world clock moves in ten minute steps", () => {
  expect(clockOf(15116)).toBe("21:06");
  expect(clockOf(15116, 10)).toBe("21:00");
});

test("join alert carries the skin id", () => {
  const { s } = make();
  s.handle("player.join", { player: "Bex", online: 4, max: 20, head: "abc123" }, 0);
  expect(s.frame(0).icon).toBe("head:Bex:abc123");
  s.handle("player.quit", { player: "Otto", online: 3, max: 20, head: null }, 0);
  expect(s.queue[s.queue.length - 1].card.icon).toBe("head:Otto:");
});

test("slime chunk alerts and joins the rotation until left", () => {
  const { s } = make();
  s.handle("slimechunk.enter", { world: "world", chunk_x: 1, chunk_z: 2 }, 0);
  const [card, l] = frame(s, 0);
  expect(l).toBe("alert slimechunk.enter");
  expect(card.icon).toBe("slime");
  expect(s.ambientIds(10)).toContain("slime");
  s.handle("slimechunk.leave", {}, 11);
  expect(s.ambientIds(11)).not.toContain("slime");
});

test("snapshot restores slime chunk state", () => {
  const s = new BarState(() => {});
  s.handle("snapshot", { players: 1, max: 20, slime_chunk: true }, 0);
  expect(s.ambientIds(0)).toContain("slime");
});

test("wheel flips idle screens", () => {
  const { s } = make();
  expect(label(s, 0)).toBe("players");
  s.turnWheel(1, 1);
  expect(label(s, 1)).toBe("world");
  expect(CRITICAL).toBe(4);
});

test("mass disconnect becomes one counting card", () => {
  const { s } = make();
  s.handle("snapshot", { players: 30, max: 20, permissions: [] }, 0);
  for (let i = 0; i < 3; i++) quit(s, `P${i}`, 29 - i, 0.1 * i);
  expect(label(s, 0.3)).toBe("alert player.quit"); // still individual below the threshold
  for (let i = 3; i < 30; i++) quit(s, `P${i}`, 29 - i, 0.3 + 0.01 * i);
  const [card, l] = frame(s, 1);
  expect(l).toBe("alert player.quit.burst");
  expect([card.icon, card.line1, card.line2]).toEqual(["server", "30 LEFT", "ONLINE 0/20"]);
  expect(s.queue.map((a) => a.kind)).toEqual([]); // the single alerts were folded in
  expect(s.needsFace("skinP29")).toBe(false);
  expect(label(s, 5.5)).not.toBe("alert player.quit.burst");
});

test("burst card stays up while the burst continues", () => {
  const { s } = make();
  for (let i = 0; i < 5; i++) quit(s, `P${i}`, 10, 0);
  s.frame(0);
  quit(s, "P5", 9, 3);
  expect(frame(s, 6)[0].line1).toBe("6 LEFT"); // 6 s after it appeared, extended by the late quit
  expect(label(s, 7)).not.toBe("alert player.quit.burst");
});

test("single quits still fetch faces", () => {
  const { s } = make();
  quit(s, "Mira", 2, 0);
  expect(s.needsFace("skinMira")).toBe(true);
});

test("server stop drops stale alerts", () => {
  const { s } = make();
  s.handle("player.join", { player: "Bex", online: 2, max: 20 }, 0);
  s.handle("portal.activate", { player: "Bex", to: "Hub" }, 0);
  s.handle("server.stop", { reason: "shutdown" }, 0.1);
  expect(label(s, 0.1)).toBe("alert server.stop");
  expect(s.queue).toEqual([]);
  expect(label(s, 6)).toBe("offline");
});

test("advancement shows title, player and frame colour", () => {
  const { s } = make();
  s.handle("advancement", { player: "Mira", head: "abc", title: "Sweet Dreams", frame: "challenge", count: 1 }, 0);
  const [card, l] = frame(s, 0);
  expect(l).toBe("alert advancement");
  expect([card.icon, card.line1, card.line2, card.color1]).toEqual(["head:Mira:abc", "Sweet Dreams", "Mira", PURPLE]);
  expect(s.current?.priority).toBe(3);
});

test("advancement batch from the server shows its count", () => {
  const { s } = make();
  s.handle("advancement", { player: "Mira", title: "Stone Age", frame: "task", count: 120 }, 0);
  expect(s.frame(0).line1).toBe("120 ADVANCEMENTS");
});

test("any kind bursts and counts items", () => {
  const { s } = make();
  for (let i = 0; i < 5; i++) {
    s.handle("advancement", { player: `P${i}`, title: "Stone Age", frame: "task", count: 2 }, 0.1 * i);
  }
  const [card, l] = frame(s, 1);
  expect([l, card.line1, card.line2]).toEqual(["alert advancement.burst", "10 ADVANCEMENTS", "LAST P4"]);
  for (let i = 0; i < 4; i++) s.handle("portal.activate", { player: "Bex", to: "Hub" }, 1);
  // Portal trips outrank advancements, so their burst card takes the screen.
  expect(s.current?.kind).toBe("portal.activate.burst");
  expect(s.current?.card.line1).toBe("4X > Hub");
  expect(s.queue[0].kind).toBe("advancement.burst");
});

test("queue is capped and skipped alerts are reported", () => {
  const { s } = make();
  // Distinct kinds so nothing merges: 1 showing + 8 queued, the rest dropped.
  for (let i = 0; i < 12; i++) s.alert(`custom.${i}`, s.ambientCard("players", 0), 1);
  expect(s.queue.length).toBe(8);
  expect(s.dropped).toBe(3);
  s.handle("autostop.scheduled", { remaining_s: 30 }, 0);
  expect(s.current?.kind).toBe("autostop.scheduled"); // critical alerts are never dropped
});

test("stale alerts are skipped then summarised", () => {
  const { s } = make();
  s.handle("portal.activate", { player: "Bex", to: "Hub" }, 0);
  s.handle("player.join", { player: "Otto", online: 2, max: 20 }, 0);
  s.frame(0);
  const [card, l] = frame(s, 40); // the queued join waited too long
  expect(l).toBe("alert overflow");
  expect(card.line1).toBe("+1 MORE");
});

test("region enter alerts and adds an idle screen until leaving", () => {
  const { s } = make();
  s.handle("region.enter", { region: "Spawn", owner: "Mira", own: false, pvp: false, may_build: false }, 1);
  const [card, l] = frame(s, 1);
  expect(l).toBe("alert region.enter");
  expect([card.icon, card.line1, card.line2]).toEqual(["shield-denied", "Spawn", "SAFE ZONE"]);
  expect(s.ambientIds(10)).toContain("region");
  s.handle("region.leave", { region: "Spawn" }, 11);
  expect(s.ambientIds(11)).not.toContain("region");
});

test("region card says whose land it is", () => {
  expect(regionCard({ region: "Base", own: true, pvp: true, may_build: true }).line2).toBe("YOUR LAND");
  const card = regionCard({ region: "Farm", owner: "Otto", own: false, pvp: true, may_build: true });
  expect([card.icon, card.line2]).toEqual(["shield", "BY Otto"]);
});

test("snapshot restores the current region", () => {
  const { s } = make();
  s.handle("snapshot", {
    online: true, players: 1, max: 20, permissions: [],
    region: { region: "Base", own: true, pvp: true, may_build: true },
  }, 0);
  expect(s.ambientCard("region", 0).line1).toBe("Base");
});

test("visitor cards name one to three and count more", () => {
  const { s } = make();
  s.handle("region.visitor", { region: "Base", visitors: ["Steve"], count: 1, head: "abc" }, 1);
  const card = s.frame(1);
  expect([card.icon, card.line1, card.line2]).toEqual(["head:Steve:abc", "Steve", "IN Base"]);
  s.pressBack(2);
  s.handle("region.visitor", { region: "Base", visitors: ["Alex", "Sam"], count: 2, head: null }, 70);
  expect(s.frame(70).line1).toBe("Alex +1");
  s.pressBack(71);
  s.handle("region.visitor", { region: "Base", visitors: ["A", "B", "C", "D", "E"], count: 7 }, 140);
  expect(s.frame(140).line1).toBe("7 VISITORS");
});

test("visitor bursts across regions fold into one count", () => {
  const { s } = make();
  ["Base", "Farm", "Mine", "Tower"].forEach((region, i) => {
    s.handle("region.visitor", { region, visitors: [`P${i}`], count: 1 }, 1 + i * 0.1);
  });
  const [card, l] = frame(s, 2);
  expect(l).toBe("alert region.visitor.burst");
  expect(card.line1).toBe("4 VISITORS");
});

test("focus mode holds visitor alerts", () => {
  const { s } = make();
  s.setFocus(true, 1);
  s.handle("region.visitor", { region: "Base", visitors: ["Steve"], count: 1 }, 2);
  expect(label(s, 2)).toBe("focus");
  expect(s.held.length).toBe(1);
});

test("ok names the stopping server behind a proxy", () => {
  const { s, sent } = make(["action.autostop_abort"]);
  s.handle("autostop.scheduled", { remaining_s: 30, server: "survival" }, 0);
  s.frame(0);
  s.frame(10);
  s.pressOk(10);
  expect(sent).toEqual([{ type: "action.invoke", action: "autostop.abort", server: "survival" }]);
});

test("malformed events do not throw", () => {
  const { s } = make();
  for (const kind of ["player.join", "bedtime.enter", "portal.activate", "advancement", "region.visitor", "server.tps",
    "autostop.scheduled", "region.enter"]) {
    expect(() => s.handle(kind, {}, 1)).not.toThrow();
  }
});
