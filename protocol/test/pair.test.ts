// Wave 1A-2 dual-compat & wire-stability tests for protocol/pair.ts and protocol/noise/channel.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  AUTH_PREFIX,
  PAIR_LINK_PREFIX,
  PAIR_PREFIX,
  UT_PAIR_LINK_PREFIX,
  b64u,
  decodePairCode,
  encodePairCode,
  encodePairLink,
  type PairCode,
} from "../pair.ts";
import { PROLOGUE } from "../noise/channel.ts";

test("wire-protocol v1 crypto constants remain immutable", () => {
  assert.equal(AUTH_PREFIX, "sbot-auth/1");
  assert.equal(PAIR_PREFIX, "sbot-pair/1");
  assert.equal(new TextDecoder().decode(PROLOGUE), "sbot-noise/1");
});

test("decodePairCode accepts untread://pair#, sstudiobot://pair#, and bare v1. codes", () => {
  const sample: PairCode = {
    v: 1,
    hub_pk: b64u(randomBytes(32)),
    relay: "wss://relay.example.com/v1/peer",
    secret: b64u(randomBytes(32)),
    role: "client",
    exp: 1_800_000_000_000,
  };
  const code = encodePairCode(sample);
  const sbotLink = encodePairLink(sample);
  const utLink = `${UT_PAIR_LINK_PREFIX}${code}`;

  assert.equal(PAIR_LINK_PREFIX, "sstudiobot://pair#");
  assert.equal(UT_PAIR_LINK_PREFIX, "untread://pair#");
  assert.ok(sbotLink.startsWith(PAIR_LINK_PREFIX));
  assert.deepEqual(decodePairCode(sbotLink), sample);
  assert.deepEqual(decodePairCode(utLink), sample);
  assert.deepEqual(decodePairCode(`  ${utLink}\n`), sample);
  assert.deepEqual(decodePairCode(code), sample);
  assert.throws(() => decodePairCode(`other://pair#${code}`));
});
