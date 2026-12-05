# Randomness

## Source

drand **evmnet**: chain hash `04f1e9062b8a81f848fded9c12306733282b2727ecced50032187751166ec8c3`, a beacon every 3 s, scheme `bls-bn254-unchained-on-g1`.

The beacon is verified on-chain by `r/drand` from [gnolang/gno#6268](https://github.com/gnolang/gno/pull/6268), using Gno's native `crypto/bn254` pairing. That PR is **not merged**. PickProof deploys its own copy under your namespace (`scripts/copy-drand.sh`). Whether Onyx accepts it is the first thing to test.

Never used as randomness: block height, block time, organiser input, frontend values, or any relayer value that r/drand has not verified.

## Flow

1. `Close` hashes the entry list (`EntriesHash`) and stores it. Nothing about the list can change after this.
2. In the same transaction, `Close` calls `drand.RequestAfter(now + 30)`. The request is pinned to the first evmnet round published after that time. r/drand also never accepts a round earlier than its own 5 s safety gap.
3. A relayer fetches that round from drand and calls `drand.Submit(round, signature)`. r/drand rejects bad signatures and rounds nobody requested.
4. `Draw` reads `drand.Get(requestID)`, which only answers once the verified beacon is stored:

   `randomness = SHA-256(beacon ‖ pickproofRealmAddress ‖ ":" ‖ requestID)`, where `beacon = SHA-256(signature)`.

5. `fairdraw.Draw(randomness, roundID, entries, slots)` produces the order.

## Exact encoding

`u64(x)` is 8 bytes big-endian; `‖` is concatenation; strings are UTF-8; `D = "fairdraw/v1"`.

```
entriesHash = SHA-256( D ‖ 0x00 ‖ u64(n) ‖ u64(len(e1)) ‖ e1 ‖ … ‖ u64(len(en)) ‖ en )
seed        = SHA-256( D ‖ 0x00 ‖ u64(len(roundID)) ‖ roundID ‖ entriesHash ‖ randomness )
block[k]    = SHA-256( seed ‖ u64(k) )          k = 0, 1, 2, …
stream      = block[0][0:8], block[0][8:16], block[0][16:24], block[0][24:32], block[1][0:8], …  (as u64)
below(m)    = next stream value v with v ≥ (2^64 mod m), returned as v mod m
order       = [0..n-1]; for i = n-1 down to 1: j = below(i+1); swap(order[i], order[j])
winners     = entries[order[0..slots-1]], waitlist = the rest in order
```

Entries are the bech32 address strings in registration order. `roundID` is the decimal round number as a string.

Test vector: randomness = SHA-256("fairdraw test randomness"), roundID "1", entries alice…grace, slots 3:
- seed `dcc19222…5aa1252`
- order grace, dave, carol, erin, bob, frank, alice

This vector is in `fairdraw_test.gno` and reproduced by an independent Python script and by the JS port.

## Failure behaviour

| Situation | Result |
|---|---|
| Beacon not delivered yet | `Draw` panics; round stays `AwaitingRandomness` |
| Invalid signature submitted | `drand.Submit` panics; nothing stored |
| No beacon 24 h after Close | `CancelStuck` (anyone) → `Cancelled`, full refunds |
| Draw called twice | Second call panics (state is no longer `AwaitingRandomness`) |

There is no fallback to weaker randomness, ever.

## Trust assumptions

- drand's threshold of League of Entropy nodes does not collude.
- BN254 offers about 100-bit security, against about 128 for drand's BLS12-381 networks.
- Relayers are trusted for liveness only.
- If a block proposer set block time far behind real time, a request could pin to an already-public round. The 30 s delay widens the margin but cannot rule this out. The verifiers flag a round published before the freeze.
