/**
 * Pairing strings from `/busybar link`. A port of the barmc bridge's `pairing.py`, minus key
 * pinning, which the Bar's fetch cannot do.
 *
 * A pairing string is the stream URL with the token as user info and, when the plugin runs with
 * `Tls: auto`, the SHA-256 of its certificate's public key as fragment. `https://` is implied; only
 * a server with TLS off says `http://`:
 *
 *     <token>@203.0.113.7:9123#sha256=<base64url>
 *
 * The Bar only trusts certificates from public certificate authorities and has no way to pin a
 * key, so it cannot reach a server in `Tls: auto` mode: it rejects the self-signed certificate
 * during the handshake. Such strings are refused here with a reason players can pass on.
 */

/** Where and how to connect, split out of a pairing string. */
export interface Pairing {
  /** Stream base URL, without token or fingerprint. */
  server: string;
  /** Bearer token, sent in the Authorization header. */
  token: string;
}

/** Why a pairing string cannot be used, as two short lines for the display. */
export class PairingError extends Error {
  readonly line1: string;
  readonly line2: string;

  constructor(line1: string, line2: string, message: string) {
    super(message);
    this.line1 = line1;
    this.line2 = line2;
  }
}

/** Splits the line shown by `/busybar link`. Throws PairingError with a reason players can act on. */
export function parsePairing(input: string): Pairing {
  let text = input.trim();
  if (text === "") throw new PairingError("NOT PAIRED", "SEE SETTINGS", "no pairing string in the settings");
  if (text.indexOf("://") < 0) text = "https://" + text;
  const scheme = text.slice(0, text.indexOf("://")).toLowerCase();
  if (scheme !== "http" && scheme !== "https") {
    throw new PairingError("BAD PAIRING", "SEE SETTINGS", "expected the line from /busybar link");
  }
  let rest = text.slice(scheme.length + 3);
  const hash = rest.indexOf("#");
  const fragment = hash < 0 ? "" : rest.slice(hash + 1);
  if (hash >= 0) rest = rest.slice(0, hash);
  const slash = rest.indexOf("/");
  const netloc = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? "" : rest.slice(slash);
  const at = netloc.lastIndexOf("@");
  if (at <= 0) throw new PairingError("BAD PAIRING", "NO TOKEN", "it holds no token; copy the whole line from /busybar link");
  const hostport = netloc.slice(at + 1);
  if (hostport === "") throw new PairingError("BAD PAIRING", "NO SERVER", "it names no server");
  if (fragment !== "") {
    throw new PairingError("TLS AUTO", "NOT SUPPORTED",
      "the server uses Tls: auto, whose self-signed certificate the Bar cannot verify; " +
      "ask the admin to set Tls to keystore (a real certificate) or off");
  }
  let token: string;
  try {
    token = decodeURIComponent(netloc.slice(0, at));
  } catch {
    throw new PairingError("BAD PAIRING", "BAD TOKEN", "the token is damaged; copy the whole line from /busybar link");
  }
  return { server: `${scheme}://${hostport}${path}`.replace(/\/+$/, ""), token };
}

/** Whether `url` points at this machine or a private network, where plain HTTP is tolerable. */
export function isLocal(url: string): boolean {
  let hostport = url.replace(/^[a-z]+:\/\//i, "").split("/")[0];
  hostport = hostport.slice(hostport.lastIndexOf("@") + 1);
  const host = (hostport.startsWith("[") ? hostport.slice(1, hostport.indexOf("]")) : hostport.split(":")[0]).toLowerCase();
  if (host === "localhost" || host === "::1") return true;
  // IPv6 unique local (fc00::/7) and link-local (fe80::/10) addresses.
  if (host.includes(":")) return /^f[cd]|^fe[89ab]/.test(host);
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
