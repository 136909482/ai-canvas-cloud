import dns from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Agent } from "undici";
import ipaddr from "ipaddr.js";

type ResolveHost = (
  host: string,
  options: { all: true },
) => Promise<LookupAddress[]>;

function isPublicAddress({ address, family }: LookupAddress) {
  if (
    (family !== 4 && family !== 6) ||
    isIP(address) !== family ||
    address.includes("%")
  )
    return false;
  // Normalize IPv4-mapped addresses before checking private and special ranges.
  const ip = ipaddr.process(address);
  return (
    ip.range() === "unicast" &&
    (ip.kind() === "ipv4" || (ip.toByteArray()[0]! & 0xe0) === 0x20)
  );
}

async function pinPublicHost(host: string, resolve: ResolveHost = dns.lookup) {
  const family = isIP(host);
  const answers = family
    ? [{ address: host, family }]
    : await resolve(host, { all: true }).catch(() => []);
  const addresses = answers.map(({ address, family }) => ({ address, family }));
  if (!addresses.length || !addresses.every(isPublicAddress))
    throw new Error("Provider host is not allowed");

  // Keep the original HTTPS hostname for TLS and Host. Every connection,
  // including dual-stack fallback, can use only these verified answers.
  const pinned: LookupFunction = (requested, options, callback) => {
    const family =
      options.family === "IPv4"
        ? 4
        : options.family === "IPv6"
          ? 6
          : options.family;
    const matches = addresses.filter(
      (entry) => !family || entry.family === family,
    );
    const first = matches[0];
    if (requested !== host || !first) {
      callback(
        Object.assign(new Error("Provider host is not allowed"), {
          code: "ENOTFOUND",
        }),
        "",
      );
      return;
    }
    if (options.all)
      callback(
        null,
        matches.map((entry) => ({ ...entry })),
      );
    else callback(null, first.address, first.family);
  };
  return pinned;
}

export async function preparePublicHttps(
  value: string | URL,
  resolve?: ResolveHost,
) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Provider URL is not allowed");
  const lookup = await pinPublicHost(
    url.hostname.replace(/^\[|\]$/g, ""),
    resolve,
  );
  return {
    href: url.href,
    hostname: url.hostname,
    async request(init: RequestInit, fetchProvider = globalThis.fetch) {
      const dispatcher = new Agent({ connections: 1, connect: { lookup } });
      try {
        const options = { ...init, redirect: "error" as const, dispatcher };
        // Node's bundled dispatcher types can differ from the standalone Agent.
        return await fetchProvider(new URL(url), options as RequestInit);
      } finally {
        // Graceful close waits for body consumption or cancellation. Awaiting
        // it here would block streaming responses before the reader starts.
        void dispatcher
          .close()
          .catch(() => dispatcher.destroy())
          .catch(() => undefined);
      }
    },
  };
}
