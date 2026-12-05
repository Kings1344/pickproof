# Verifying a round

Anyone can check a round without trusting the realm's winner list or the web app.

## What gets checked

| Check | How | Fails when |
|---|---|---|
| Participant list | No duplicate addresses | A duplicate appears |
| Participant commitment | Recompute `EntriesHash(entries)` | Entries were changed after the freeze |
| Randomness timing | drand round publish time = 1727521075 + (round − 1) × 3 | Round was published before the list froze |
| Randomness proof | Fetch the round from api.drand.sh; check randomness = SHA-256(signature); derive SHA-256(beacon ‖ realm ‖ ":" ‖ requestId) | On-chain randomness isn't the drand beacon for this round and request |
| Seed derivation | Recompute the seed from randomness, round id and commitment | Mismatch |
| Winner / waitlist selection | Rerun fairdraw; compare with the recorded order | Any position differs |

Outcomes:
- **Verified:** every check ran and passed.
- **Verification failed:** at least one check failed.
- **Incomplete data:** the round isn't closed or drawn yet.
- **Randomness proof unavailable:** drand couldn't be reached; the other checks may still pass, but the result is never reported as verified.

The BLS signature itself was checked on-chain by r/drand. The off-chain tools confirm the on-chain value equals what the drand network publishes.

## In the browser

Open **Verify** in the app and enter the round number.

## From the command line

```sh
gnokey query vm/qeval -remote https://rpc.onyx.testnets.gno.land:443 \
  -data 'gno.land/r/<ns>/pickproof/v0.RoundJSON("1")' > round.txt
cd verify && go run . -json ../round.txt
```

Exit codes: 0 verified, 1 failed, 3 incomplete. Use `-offline` to skip the drand fetch (the result is then incomplete).

## By hand

The full byte encoding is in RANDOMNESS.md. Any language with SHA-256 can reproduce it.
