# PickProof

Fair draws for scarce slots. Provable, not promised.

PickProof is an allocation protocol on Gno.land for whitelists, tickets, grant shortlists and giveaways. An organiser sets the rules, people enter, and the entry list freezes. A drand beacon, published after the freeze and checked on-chain, then orders the entries. Winners claim; unclaimed slots pass down an ordered waitlist. Anyone can recompute the result.

It is not a raffle site. The selection engine is **fairdraw**, a stateless Gno package any realm can import. The PickProof realm and web app are one use of it.

## Status: what works, what's untested, what's blocked

| Item | Status |
|---|---|
| fairdraw package | Done. 10 tests pass (run as Go). Fixed vector reproduced in Python; JS port matches Go on 150 random cases. |
| PickProof realm | Written. Type-checked against a Go stand-in for the Gno APIs. Lifecycle, claims, rollover, payouts and cancellations simulated. **`gno test` not yet run** (no gno toolchain in my build environment). |
| Realm tests (`pickproof_test.gno`) | Written, including a real drand beacon and a tampered one. **Not yet run.** |
| drand randomness | Uses `r/drand` from [gnolang/gno#6268](https://github.com/gnolang/gno/pull/6268) (open PR, not merged). Copied into your namespace by `scripts/copy-drand.sh`. **Not yet run on Onyx.** |
| Web app | Done: Explore, Round, Create, My entries, Results, Verify, Developer. Rendered and checked at desktop and mobile sizes against a mock node. **Adena calls not yet exercised with a real wallet.** |
| Browser verifier | Done. 9 scenarios plus 6 RPC-parsing checks pass with a mocked network: honest round, swapped winner, edited entries, substituted randomness, stale drand round, drand unreachable, no-draw rounds. |
| CLI verifier (`verify/`) | Done. Passes honest rounds and catches tampering. |
| Onyx deployment | **Not done.** Needs your key and a machine with the gno tools. Steps below. No addresses or hashes exist yet. |
| Organiser bond | **Not implemented, on purpose.** After `CreateRound` the organiser has no required action, so a bond would have nothing to secure. |

## How a round works

1. **CreateRound**: slots, deposit, minimum entries, registration length and claim window. All fixed. The organiser has no power after this.
2. **Enter**: one entry per address, paying the exact refundable deposit.
3. **Close** (anyone, after registration ends): hashes and freezes the list, then:
   - below the minimum (or zero entries): Cancelled, with full refunds
   - entries ≤ slots: everyone is offered a slot, no draw
   - otherwise: requests the first drand round published ≥ 30 seconds later
4. A relayer delivers the beacon, and r/drand verifies its BLS signature on-chain.
5. **Draw** (anyone, once): fairdraw orders the entries. The first `slots` are offered; the rest are the waitlist.
6. **Claim** before the deadline. **Advance** (anyone, after it) expires unclaimed offers and offers the next people in order.
7. **Withdraw**: each entrant pulls their own payout.
   - Expired offers forfeit their deposit to the claimed winners.
   - Cancelled rounds refund everyone.
   - If the beacon never arrives within 24 hours, **CancelStuck** (anyone) refunds everyone. There is never a weaker fallback.

States: `RegistrationOpen → AwaitingRandomness → Claiming → Completed`, or `→ Cancelled`. Transitions are enforced in `state.gno`.

## Repo layout

```
gno.land/p/<ns>/fairdraw/      reusable selection package + tests
gno.land/r/<ns>/pickproof/     realm: state, rounds, entries, randomness, claims, settlement, json, render, tests
gno.land/{p,r}/<ns>/drand/     drand realm, copied in by scripts/copy-drand.sh (not committed)
web/                           the app (plain HTML/CSS/JS modules, no build step) + tests
verify/                        command-line verifier (Go)
scripts/                       setup-gno.sh, set-namespace.sh, copy-drand.sh
docs/                          ARCHITECTURE, SECURITY, RANDOMNESS, VERIFICATION
```

`<ns>` starts as the placeholder `kingsley`.

## Run it

Requirements: Linux, macOS or WSL; Go 1.25+; Node 20+; git, make, perl, python3.

```sh
./scripts/setup-gno.sh                 # gno at PR #6268; installs gno, gnokey, gnodev, gnodrand
export GNOROOT=$HOME/.cache/fairqueue-gno PATH=$PATH:$(go env GOPATH)/bin

gnokey add pp                           # your key; fund it at https://faucet.gno.land
export NS=g1YOURADDRESS
./scripts/set-namespace.sh $NS          # realm, package and web/js/config.js
./scripts/copy-drand.sh $NS

make test NS=$NS                        # gno tests + Go verifier + JS tests
```

### Locally with gnodev

```sh
make dev NS=$NS                         # terminal 1
GNODRAND_MNEMONIC="source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast" \
  gnodrand -remote http://127.0.0.1:26657 -chain-id dev -pkgpath gno.land/r/$NS/drand/v0   # terminal 2
make web                                # terminal 3, then open:
# http://localhost:8080/?rpc=http://127.0.0.1:26657&chain=dev&gnoweb=http://127.0.0.1:8888
```

In Adena, add a custom network `dev` with RPC `http://127.0.0.1:26657`.

### Deploy to Onyx

```sh
ONYX="-chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443"
for pkg in p/$NS/drand r/$NS/drand p/$NS/fairdraw r/$NS/pickproof; do
  gnokey maketx addpkg -pkgdir ./gno.land/$pkg -pkgpath gno.land/$pkg/v0 \
    -gas-fee 10000000ugnot -gas-wanted 80000000 -broadcast $ONYX pp
done
GNODRAND_PASSWORD=... gnodrand -key pp -chain-id onyx-1 \
  -remote https://rpc.onyx.testnets.gno.land:443 -pkgpath gno.land/r/$NS/drand/v0
```

If a deploy runs out of gas, raise `-gas-wanted`. If an import like `gno.land/p/nt/avl/v0` is "not found", Onyx runs an older gno; check which path it has. Record each tx hash below once it lands. Then put the web app on any static host (`web/` as is).

| Deployment | Value |
|---|---|
| Network | onyx-1 |
| fairdraw | `gno.land/p/<ns>/fairdraw/v0`, tx: _pending_ |
| pickproof | `gno.land/r/<ns>/pickproof/v0`, tx: _pending_ |
| drand | `gno.land/r/<ns>/drand/v0`, tx: _pending_ |
| Web app | _pending_ |

### Verify a round

In the app: **Verify**, then enter the round number. From the command line:

```sh
gnokey query vm/qeval -remote https://rpc.onyx.testnets.gno.land:443 \
  -data "gno.land/r/$NS/pickproof/v0.RoundJSON(\"1\")" > round.txt
cd verify && go run . -json ../round.txt
```

## Limits

- One entry per address is not one per person. Deposits make extra wallets cost something but don't stop them.
- Randomness is as good as drand's League of Entropy threshold. evmnet's BN254 curve gives about 100-bit security.
- A relayer can delay a beacon but can't fake one. After 24 hours, anyone can cancel with full refunds.
- The browser and CLI verifiers check the on-chain value against the beacon drand publishes. They do not re-check the BLS signature themselves; r/drand did that on-chain.
- The contract can't force the organiser to deliver the real-world prize. The eligibility note is informational.
- Max 500 entries and 500 slots per round.

## Credits

drand verification on Gno is by albttx ([gno-drand](https://github.com/albttx/gno-drand), upstreaming in [gnolang/gno#6268](https://github.com/gnolang/gno/pull/6268)). It is copied in by script, not committed here.
