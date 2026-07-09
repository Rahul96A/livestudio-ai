import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * SSRF guard: resolves a hostname and rejects private, loopback,
 * link-local, and metadata-service addresses. Used by fetch_url and any
 * tool that dials arbitrary user/model-supplied hosts.
 */

function ipv4ToInt(ip: string): number {
  const [a, b, c, d] = ip.split(".").map(Number);
  return ((a! << 24) | (b! << 16) | (c! << 8) | d!) >>> 0;
}

function inCidr(ip: number, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) === (ipv4ToInt(base) & mask);
}

const PRIVATE_V4: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local + cloud metadata (169.254.169.254)
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["192.0.0.0", 24],
  ["198.18.0.0", 15],
];

export function isPrivateIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return PRIVATE_V4.some(([base, bits]) => inCidr(n, base, bits));
}

export function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  return (
    lower === "::" ||
    lower === "::1" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe80") ||
    lower.startsWith("::ffff:") // v4-mapped — resolve the embedded v4
  );
}

export async function isPrivateHostname(hostname: string): Promise<boolean> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (bare === "localhost" || bare.endsWith(".localhost") || bare.endsWith(".internal")) {
    return true;
  }
  const version = isIP(bare);
  if (version === 4) return isPrivateIpv4(bare);
  if (version === 6) {
    if (bare.toLowerCase().startsWith("::ffff:")) {
      const v4 = bare.slice(bare.lastIndexOf(":") + 1);
      return isIP(v4) === 4 ? isPrivateIpv4(v4) : true;
    }
    return isPrivateIpv6(bare);
  }
  try {
    const results = await lookup(bare, { all: true });
    return results.some((r) =>
      r.family === 4 ? isPrivateIpv4(r.address) : isPrivateIpv6(r.address),
    );
  } catch {
    return true; // fail closed on resolution errors
  }
}
