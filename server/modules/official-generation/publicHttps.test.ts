import assert from "node:assert/strict";
import test from "node:test";
import tls from "node:tls";
import type { LookupFunction } from "node:net";
import { preparePublicHttps } from "./publicHttps.js";

test("official HTTPS rejects credentials, reserved and mapped addresses, and mixed DNS answers", async () => {
  for (const value of [
    "http://1.1.1.1/",
    "https://name@1.1.1.1/",
    "https://127.0.0.1/",
    "https://100.64.0.1/",
    "https://169.254.169.254/",
    "https://203.0.113.1/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://[::ffff:c0a8:1]/",
    "https://[fc00::1]/",
    "https://[fe80::1]/",
    "https://[64:ff9b::7f00:1]/",
    "https://[2001:db8::1]/",
  ])
    await assert.rejects(preparePublicHttps(value), /not allowed/);
  for (const addresses of [
    [],
    [
      { address: "1.1.1.1", family: 4 },
      { address: "::ffff:10.0.0.1", family: 6 },
    ],
  ])
    await assert.rejects(
      preparePublicHttps("https://relay.invalid", async () => addresses),
      /not allowed/,
    );
});

test("actual TLS connection uses only the validated DNS answers with the original server name", async (t) => {
  const host = "relay.invalid";
  const valid = [
    { address: "1.1.1.1", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ];
  let calls = 0;
  const endpoint = await preparePublicHttps(
    "https://" + host + "/v1",
    async () => (++calls === 1 ? valid : [{ address: "127.0.0.1", family: 4 }]),
  );
  const connections: { servername: string; lookup: LookupFunction }[] = [];
  t.mock.method(tls, "connect", (options: (typeof connections)[number]) => {
    connections.push(options);
    throw new Error("No network in tests");
  });
  for (let i = 0; i < 2; i++)
    await assert.rejects(
      endpoint.request({ signal: AbortSignal.timeout(1500) }),
    );
  assert.equal(connections.length, 2);
  for (const { servername, lookup } of connections) {
    assert.equal(servername, host);
    lookup(host, { all: true }, (error, result) => {
      assert.ifError(error);
      assert.deepEqual(result, valid);
    });
    lookup(host, { family: 6 }, (error, result, family) => {
      assert.ifError(error);
      assert.equal(result, valid[1].address);
      assert.equal(family, 6);
    });
    lookup("changed.invalid", {}, (error) =>
      assert.equal(error?.code, "ENOTFOUND"),
    );
  }
  assert.equal(calls, 1);
});
