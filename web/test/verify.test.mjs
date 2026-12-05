// Run: node web/test/verify.test.mjs   (Node 20+)
// Tests the browser verifier and the RPC parsing with a mocked network.
import { verifyRound, OUTCOME } from "../js/verify.js";
import { draw, hex, unhex, sha256, deriveRequestRandomness } from "../js/fairdraw.js";
import { parseQevalJSON, parseQevalString, abciQuery, evalString } from "../js/gno.js";

let fails = 0;
const ok = (c, m) => {
  if (!c) {
    fails++;
    console.error("FAIL:", m);
  }
};

// A real drand evmnet beacon (round 1), the same one the Gno tests use.
const SIG1 = "11f812d738a36b2210dc88c2d635ad8039588205f42445d6de09e6530165c3462a23aca348c84badcf8df5321ac24577b7963d5b0d780bc4626baedb45cde373";
const beacon = await sha256(unhex(SIG1));
const REALM = "g1pickproofrealmaddressxxxxxxxxxxxxxxxxx";
const GENESIS = 1727521075;

async function makeRound({ n = 6, slots = 2, id = "7" } = {}) {
  const entries = Array.from({ length: n }, (_, i) => `g1entrant${i}`);
  const rnd = await deriveRequestRandomness(beacon, REALM, "1");
  const d = await draw(rnd, id, entries, slots);
  return {
    id, realm: REALM, title: "Test", state: "Completed", slots, entries,
    entriesHash: hex(d.entriesHash), needsDraw: n > slots, requestId: "1", drandRound: 1,
    closedAt: GENESIS - 100, randomness: hex(rnd), seed: hex(d.seed), order: d.ordered,
    slotStates: d.ordered.map((_, i) => (i < slots ? "claimed" : "waitlist")),
  };
}

const drandOK = async () => ({ ok: true, json: async () => ({ round: 1, signature: SIG1, randomness: hex(beacon) }) });
const drandDown = async () => {
  throw new Error("network down");
};

// 1. Honest round verifies.
let r = await makeRound();
let v = await verifyRound(r, { fetchImpl: drandOK });
ok(v.outcome === OUTCOME.VERIFIED, `honest round: ${v.outcome} ${JSON.stringify(v.checks)}`);

// 2. Swapped winner is caught.
r = await makeRound();
[r.order[0], r.order[3]] = [r.order[3], r.order[0]];
v = await verifyRound(r, { fetchImpl: drandOK });
ok(v.outcome === OUTCOME.FAILED, "swapped order must fail");

// 3. Entry removed after the freeze is caught by the commitment.
r = await makeRound();
r.entries = r.entries.slice(1);
v = await verifyRound(r, { fetchImpl: drandOK });
ok(v.outcome === OUTCOME.FAILED && v.checks.find((c) => c.name === "Participant commitment").status === "fail", "edited entries must fail");

// 4. Randomness that isn't the drand beacon is caught, even if seed/order are self-consistent.
r = await makeRound();
const fake = await sha256(new TextEncoder().encode("organiser's favourite number"));
const fd = await draw(fake, r.id, r.entries, r.slots);
Object.assign(r, { randomness: hex(fake), seed: hex(fd.seed), order: fd.ordered });
v = await verifyRound(r, { fetchImpl: drandOK });
ok(v.outcome === OUTCOME.FAILED && v.checks.find((c) => c.name === "Randomness proof").status === "fail", "substituted randomness must fail");

// 5. drand unreachable: never "Verified".
r = await makeRound();
v = await verifyRound(r, { fetchImpl: drandDown });
ok(v.outcome === OUTCOME.NO_PROOF, `drand down: ${v.outcome}`);

// 6. Randomness pinned to a round published before the freeze is caught.
r = await makeRound();
r.closedAt = GENESIS + 1000;
v = await verifyRound(r, { fetchImpl: drandOK });
ok(v.outcome === OUTCOME.FAILED, "stale drand round must fail");

// 7. Not closed yet: incomplete.
v = await verifyRound({ id: "1", entries: ["a"], entriesHash: "" });
ok(v.outcome === OUTCOME.INCOMPLETE, "open round is incomplete");

// 8. Entries <= slots: order must equal registration order.
r = await makeRound({ n: 2, slots: 3 });
r.needsDraw = false;
r.order = [...r.entries];
v = await verifyRound(r, { fetchImpl: drandOK });
ok(v.outcome === OUTCOME.VERIFIED, "no-draw round verifies");
r.order.reverse();
v = await verifyRound(r, { fetchImpl: drandOK });
ok(v.outcome === OUTCOME.FAILED, "reordered no-draw round fails");

// --- RPC parsing ---
const json = '[{"T":{"@type":"/gno.PrimitiveType","value":"16"},"V":{"@type":"/gno.StringValue","value":"{\\"id\\":\\"1\\"}"}}]';
ok(JSON.parse(parseQevalJSON(json)[0]).id === "1", "parse qeval_json");
ok(JSON.parse(parseQevalString('("{\\"id\\":\\"2\\",\\"t\\":\\"a\\\\\\"b\\"}" string)')).t === 'a"b', "parse qeval string");

const b64 = (s) => Buffer.from(s).toString("base64");
const rpcOK = (text) => async (url) => ({ ok: true, json: async () => ({ result: { response: { ResponseBase: { Error: null, Data: b64(text), Log: "" } } } }) });
ok((await abciQuery("vm/qeval", "x.y()", rpcOK("hello"))) === "hello", "abciQuery decodes base64");
let seenBody = null;
await abciQuery("vm/qeval", "gno.land/r/a.B()", async (u, o) => ((seenBody = JSON.parse(o.body)), rpcOK("")(u)));
ok(seenBody.method === "abci_query" && seenBody.params.path === "vm/qeval" && Buffer.from(seenBody.params.data, "base64").toString() === "gno.land/r/a.B()", "query is a JSON-RPC POST like gnokey's");
ok((await evalString("gno.land/r/a", "B()", rpcOK('("{\\"id\\":\\"1\\"}" string)'))) === '{"id":"1"}', "evalString via qeval");

const rpcErr = async () => ({ ok: true, json: async () => ({ result: { response: { ResponseBase: { Error: { "@type": "/vm.VMError" }, Data: null, Log: 'panic: unknown round 9\nstack...' } } } }) });
let msg = "";
try {
  await abciQuery("vm/qeval", "x", rpcErr);
} catch (e) {
  msg = e.message;
}
ok(msg.includes("unknown round 9"), `error message surfaced: ${msg}`);

console.log(fails ? `${fails} FAILED` : "all verify/RPC checks passed");
process.exit(fails ? 1 : 0);
