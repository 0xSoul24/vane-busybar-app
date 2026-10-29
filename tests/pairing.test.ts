// Ported from the barmc bridge's tests/test_pairing.py, minus key pinning, which the Bar cannot do.
import { expect, test } from "bun:test";
import { isLocal, PairingError, parsePairing } from "../src/pairing";

const PIN = "dU3z7bmUsaLgCAeq1YmPX-IIP30zWRWO0X0v2RuhKQ8";

test("parses a pairing string without a fingerprint", () => {
  const pairing = parsePairing("  tok_en-1@203.0.113.7:9123\n");
  expect(pairing).toEqual({ server: "https://203.0.113.7:9123", token: "tok_en-1" });
});

test("implies https but keeps an explicit scheme", () => {
  expect(parsePairing("tok@localhost:9123").server).toBe("https://localhost:9123");
  expect(parsePairing("https://tok@localhost:9123").server).toBe("https://localhost:9123");
  expect(parsePairing("http://tok@192.168.1.5:9123").server).toBe("http://192.168.1.5:9123");
});

test("keeps the path and bracketed ipv6 hosts", () => {
  expect(parsePairing("https://tok@[2001:db8::1]:9123/busybar/").server).toBe("https://[2001:db8::1]:9123/busybar");
});

test.each([
  ["", "NOT PAIRED"],
  ["203.0.113.7:9123", "NO TOKEN"],
  ["ftp://tok@host", "SEE SETTINGS"],
  ["https://tok@", "NO SERVER"],
  ["https://%E0%A4%A@host", "BAD TOKEN"],
])("rejects %p", (text, line2) => {
  try {
    parsePairing(text);
    throw new Error("accepted");
  } catch (err) {
    expect(err).toBeInstanceOf(PairingError);
    expect([(err as PairingError).line1, (err as PairingError).line2]).toContain(line2);
  }
});

test("refuses Tls auto pairing strings, which the Bar cannot verify", () => {
  try {
    parsePairing(`tok@203.0.113.7:9123#sha256=${PIN}`);
    throw new Error("accepted");
  } catch (err) {
    expect(err).toBeInstanceOf(PairingError);
    expect((err as PairingError).line1).toBe("TLS AUTO");
    expect((err as PairingError).message).toContain("keystore");
  }
});

test.each([
  ["http://localhost:9123", true],
  ["http://127.0.0.1:9123", true],
  ["http://192.168.1.5:9123", true],
  ["http://172.20.0.1:9123", true],
  ["http://[::1]:9123", true],
  ["http://[fd00::5]:9123", true],
  ["http://1.1.1.1:9123", false],
  ["http://172.32.0.1:9123", false],
  ["http://mc.example.com:9123", false],
  ["http://10.example.com:9123", false],
])("isLocal(%p) is %p", (url, local) => {
  expect(isLocal(url)).toBe(local);
});
