/** Server-sent events, from the whole text of one poll response. */

/** One server-sent event. */
export interface StreamEvent {
  kind: string;
  data: Record<string, unknown>;
}

/** The events in `text`. Comments (`: ping`) are skipped, and so is data that is not a JSON object. */
export function parseEvents(text: string): StreamEvent[] {
  const events: StreamEvent[] = [];
  let kind = "message";
  let data: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === "") {
      if (data.length > 0) {
        const event = decode(kind, data.join("\n"));
        if (event !== null) events.push(event);
      }
      kind = "message";
      data = [];
      continue;
    }
    if (line.charCodeAt(0) === 0x3a) continue; // ":" comment
    const colon = line.indexOf(":");
    const name = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.charCodeAt(0) === 0x20) value = value.slice(1);
    if (name === "event") kind = value;
    else if (name === "data") data.push(value);
  }
  return events;
}

function decode(kind: string, json: string): StreamEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    console.error(`vane-busybar: ignoring event ${kind} with invalid JSON`);
    return null;
  }
  return data !== null && typeof data === "object" && !Array.isArray(data)
    ? { kind, data: data as Record<string, unknown> }
    : null;
}
