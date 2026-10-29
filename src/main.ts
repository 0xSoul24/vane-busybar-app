import { loadValues } from "@shared/settings";
import manifest from "./appmeta/manifest.json";
import { Screen } from "./display";
import { Library } from "./icons";
import { isLocal, PairingError, parsePairing } from "./pairing";
import { AMBER, GREY, RED } from "./sprites";
import { BarState, card, type Card } from "./state";
import { PluginClient, type StreamStatus } from "./stream";

/** The name the app draws under; the device clears elements by this id. */
const APP = manifest.id;

/** How often the card is recomputed. Only changed elements are sent, so most ticks draw nothing. */
const TICK_MS = 1000;
/** Faces waiting to be fetched at most; more are skipped and keep the generic head. */
const MAX_FACE_QUEUE = 8;

const now = () => Date.now() / 1000;

const report = (err: unknown) => console.error(`vane-busybar: ${err instanceof Error ? err.message : String(err)}`);

/**
 * Entry point, called at the end of the file: the device runs this script from top to bottom and starts nothing by itself.
 *
 * While running, the app is kept alive by its polls to the server, the redraw tick and the input
 * listener. BACK without an alert on screen releases all of them; the last poll settles within
 * a few seconds.
 *
 * Moving the selector to BUSY closes the app (the firmware runs its own BUSY screen), so focus
 * mode is switched with START here, or with `/busybar busy` in game.
 */
function main(): void {
  const library = new Library();
  const screen = new Screen(APP, library);
  let state: BarState | null = null;
  let client: PluginClient | null = null;
  /** A card that stands in for the server's, while there is nothing to show or something is wrong. */
  let notice: Card | null = card("server-grey", "VANE", "STARTING", GREY, GREY);
  let connectedOnce = false;
  let tick: ReturnType<typeof setInterval> | null = null;
  let quitting = false;

  const faceQueue: string[] = [];
  let fetchingFace = false;
  let iconWanted: string | null | undefined;
  let fetchingIcon = false;

  const redraw = () => {
    if (quitting) return;
    if (notice !== null) screen.show(notice);
    else if (state !== null) screen.show(state.frame(now()));
  };

  const stopTimers = () => {
    if (tick !== null) clearInterval(tick);
    tick = null;
  };

  // The alert shows the generic head until the face arrives, then redraws. Players folded into
  // a burst card never get their own alert, so their faces are skipped.
  const fetchFaces = () => {
    if (fetchingFace || quitting || client === null) return;
    const skin = faceQueue.shift();
    if (skin === undefined) return;
    fetchingFace = true;
    void client
      .head(skin)
      .then((png) => {
        if (png !== null && state?.needsFace(skin)) library.addFace(skin, png);
      })
      .catch(report)
      .then(() => {
        fetchingFace = false;
        redraw();
        fetchFaces();
      });
  };

  // Fetches the server icon once per change of the snapshot's tag; a change while one fetch is
  // running is picked up when it ends.
  const refreshIcon = (tag: string | null) => {
    iconWanted = tag;
    if (fetchingIcon || quitting || client === null) return;
    iconWanted = undefined;
    if (tag !== null && library.useCachedServerIcon(tag)) return;
    fetchingIcon = true;
    const fetched = tag !== null ? client.icon() : Promise.resolve(null);
    void fetched
      .then((png) => library.setServerIcon(png, tag))
      .catch(report)
      .then(() => {
        fetchingIcon = false;
        redraw();
        if (iconWanted !== undefined) refreshIcon(iconWanted);
      });
  };

  const onStatus = (status: StreamStatus) => {
    if (status.state === "connected") {
      connectedOnce = true;
      notice = null;
    } else if (status.state === "retrying" && !connectedOnce) {
      notice = /TLS|certificate/i.test(status.reason)
        ? card("warn", "TLS FAILED", "CHECK CERT", AMBER, GREY)
        : card("server-grey", "NO SERVER", status.reason === "no Wi-Fi" ? "NO WI-FI" : "RETRYING", GREY, GREY);
    } else if (status.state === "outdated") {
      // The client keeps checking now and then, in case the server is updated meanwhile.
      console.error("vane-busybar: the server's vane-busybar has no poll mode; it needs a newer version");
      notice = card("warn", "UPDATE VANE", "SERVER TOO OLD", AMBER, GREY);
    } else if (status.state === "rejected") {
      // Only a new pairing string fixes this: show why, and wait for BACK.
      console.error("vane-busybar: the server rejected the token; run /busybar link in game and update the pairing string");
      notice = card("warn", "TOKEN REJECTED", "RUN /BUSYBAR LINK", RED, GREY);
      stopTimers();
    }
    redraw();
  };

  const start = async () => {
    const values = await loadValues(APP);
    if (quitting) return;
    let pairing;
    try {
      pairing = parsePairing(typeof values?.pairing === "string" ? values.pairing : "");
    } catch (err) {
      if (!(err instanceof PairingError)) throw err;
      // Nothing to connect to: show why, and wait for BACK.
      console.error(`vane-busybar: cannot use the pairing string: ${err.message}`);
      notice = card("warn", err.line1, err.line2, AMBER, GREY);
      redraw();
      return;
    }
    if (pairing.server.startsWith("http://") && !isLocal(pairing.server)) {
      console.error("vane-busybar: connecting without TLS: the token and every event cross the internet unencrypted");
    }
    const plugin = new PluginClient(pairing.server, pairing.token, {
      event: ({ kind, data }) => {
        if (state === null || quitting) return;
        state.handle(kind, data, now());
        const skin = data.head;
        if (typeof skin === "string" && skin !== "" && !library.hasFace(skin) && !faceQueue.includes(skin) &&
            faceQueue.length < MAX_FACE_QUEUE && state.needsFace(skin)) {
          faceQueue.push(skin);
          fetchFaces();
        }
        redraw();
      },
      status: onStatus,
    });
    client = plugin;
    state = new BarState((request) => void plugin.send(request), refreshIcon);
    // Until the first snapshot, the players screen says CONNECTING.
    notice = null;
    redraw();
    plugin.start();
    tick = setInterval(redraw, TICK_MS);
  };

  const quit = () => {
    quitting = true;
    stopTimers();
    client?.stop();
    void screen.close().catch(report);
    // Not detached from inside the handler itself: with nothing else left the unbind stops the app on the spot, while this handler is still running.
    setTimeout(unbind, 0);
  };

  const unbind = listen("input", (event) => {
    if (quitting) return;
    const t = now();
    if (event.key === "encoder") {
      state?.turnWheel(event.delta, t);
    } else if (event.action !== "short") {
      return;
    } else if (event.key === "back") {
      // BACK dismisses an alert; with none on screen, it leaves the app.
      if (state === null || state.current === null || notice !== null) return quit();
      state.pressBack(t);
    } else if (event.key === "ok") {
      state?.pressOk(t);
    } else if (event.key === "start") {
      state?.setFocus(!state.m.busy, t);
    }
    redraw();
  });

  redraw();
  void start().catch((err: unknown) => {
    report(err);
    notice = card("warn", "ERROR", "SEE LOG", RED, GREY);
    redraw();
  });
}

main();
