// Independent verification of a round, in the browser. Recomputes the
// commitment, fetches the beacon from the drand network (not from the realm),
// re-derives the per-request randomness, recomputes the seed and order, and
// compares with what the realm recorded. Never reports "verified" unless every
// check ran and passed.
import { CONFIG } from "./config.js";
import { draw, entriesHash, hex, unhex, sha256, deriveRequestRandomness } from "./fairdraw.js";

export const DRAND_CHAIN_HASH = "04f1e9062b8a81f848fded9c12306733282b2727ecced50032187751166ec8c3";
const GENESIS = 1727521075;
const PERIOD = 3;

export const OUTCOME = {
  VERIFIED: "Verified",
  FAILED: "Verification failed",
  INCOMPLETE: "Incomplete data",
  NO_PROOF: "Randomness proof unavailable",
};

// check status: "pass" | "fail" | "skip"
function c(name, status, detail = "") {
  return { name, status, detail };
}

export async function fetchBeacon(round, fetchImpl = fetch) {
  const url = `${CONFIG.drandApi.replace(/\/$/, "")}/${DRAND_CHAIN_HASH}/public/${round}`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`drand answered ${res.status}`);
  return res.json();
}

export async function verifyRound(r, { fetchImpl = fetch } = {}) {
  const checks = [];
  if (!r || !Array.isArray(r.entries)) {
    return { outcome: OUTCOME.INCOMPLETE, checks: [c("Round data", "fail", "round record is missing or malformed")] };
  }
  if (!r.entriesHash) {
    checks.push(c("Frozen participant list", "skip", "registration has not closed yet"));
    return { outcome: OUTCOME.INCOMPLETE, checks };
  }

  const dupes = new Set(r.entries).size !== r.entries.length;
  checks.push(c("Participant list", dupes ? "fail" : "pass", dupes ? "duplicate address found" : `${r.entries.length} unique addresses`));

  const eh = hex(await entriesHash(r.entries));
  checks.push(c("Participant commitment", eh === r.entriesHash ? "pass" : "fail", `recomputed ${eh.slice(0, 16)}…`));

  const failed = () => checks.some((x) => x.status === "fail");

  if (r.state === "Cancelled" && (!r.order || r.order.length === 0)) {
    checks.push(c("Draw", "skip", `round cancelled before a draw: ${r.cancelReason || "no reason recorded"}`));
    return { outcome: failed() ? OUTCOME.FAILED : OUTCOME.INCOMPLETE, checks };
  }

  if (!r.needsDraw) {
    const same = r.order.length === r.entries.length && r.order.every((a, i) => a === r.entries[i]);
    checks.push(c("Winner selection", same ? "pass" : "fail", "no draw needed (entries ≤ slots): order must equal registration order"));
    return { outcome: failed() ? OUTCOME.FAILED : OUTCOME.VERIFIED, checks };
  }

  if (!r.randomness) {
    checks.push(c("Randomness", "skip", `drand round ${r.drandRound} not delivered yet`));
    return { outcome: failed() ? OUTCOME.FAILED : OUTCOME.INCOMPLETE, checks };
  }

  let rnd;
  try {
    rnd = unhex(r.randomness);
    if (rnd.length !== 32) throw new Error();
  } catch (_) {
    checks.push(c("Randomness format", "fail", "not 32 bytes of hex"));
    return { outcome: OUTCOME.FAILED, checks };
  }

  const published = GENESIS + (Number(r.drandRound) - 1) * PERIOD;
  checks.push(
    c(
      "Randomness timing",
      published > r.closedAt ? "pass" : "fail",
      `entries froze ${fmt(r.closedAt)}; drand round ${r.drandRound} published ${fmt(published)}`,
    ),
  );

  let proof = "skip";
  try {
    const b = await fetchBeacon(r.drandRound, fetchImpl);
    const sigHash = hex(await sha256(unhex(b.signature)));
    const consistent = Number(b.round) === Number(r.drandRound) && sigHash === b.randomness;
    const derived = hex(await deriveRequestRandomness(unhex(b.randomness), r.realm, r.requestId));
    proof = consistent && derived === r.randomness ? "pass" : "fail";
    checks.push(
      c(
        "Randomness proof",
        proof,
        proof === "pass"
          ? "on-chain value matches the drand network's beacon for this round and request"
          : "on-chain randomness does not match the drand beacon",
      ),
    );
  } catch (e) {
    checks.push(c("Randomness proof", "skip", `could not fetch the beacon from drand (${e.message || e})`));
  }

  const res = await draw(rnd, r.id, r.entries, r.slots);
  checks.push(c("Seed derivation", hex(res.seed) === r.seed ? "pass" : "fail", ""));
  const winnersOk = res.winners.every((a, i) => r.order[i] === a);
  const waitOk = r.order.length === res.ordered.length && res.waitlist.every((a, i) => r.order[res.winners.length + i] === a);
  checks.push(c("Winner selection", winnersOk ? "pass" : "fail", `${res.winners.length} winners recomputed`));
  checks.push(c("Waitlist selection", waitOk ? "pass" : "fail", `${res.waitlist.length} in queue order`));

  let outcome = OUTCOME.VERIFIED;
  if (failed()) outcome = OUTCOME.FAILED;
  else if (proof === "skip") outcome = OUTCOME.NO_PROOF;
  return { outcome, checks, recomputed: res.ordered };
}

function fmt(unix) {
  return new Date(unix * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}
