# PickProof

Fair draws for scarce slots. Provable, not promised.

PickProof is an allocation protocol on Gno.land for whitelists, tickets, grant shortlists and giveaways. An organiser sets the rules, people enter, and the entry list freezes. A drand beacon, published after the freeze and checked on-chain, then orders the entries. Winners claim; unclaimed slots pass down an ordered waitlist. Anyone can recompute the result.

It is not a raffle site. The selection engine is **fairdraw**, a stateless Gno package any realm can import. The PickProof realm and web app are one use of it.

**Live app:** https://kings1344.github.io/pickproof/
**Realm on Onyx:** [gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/pickproof/v0](https://onyx.testnets.gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/pickproof/v0)
**A verified draw:** [round #3](https://kings1344.github.io/pickproof/#/verify/3): 3 entries, 2 slots, drand round 22968849, recomputed in your browser.

## Try it in 2 minutes

1. Install the [Adena wallet](https://adena.app) and create an account.
2. Switch Adena to **Onyx** (`onyx-1`). If it isn't listed, add a custom network with RPC `https://rpc.onyx.testnets.gno.land:443` and chain id `onyx-1`.
3. Get test GNOT from the [Gno faucet](https://faucet.gno.land) (choose Onyx).
4. Open the [live app](https://kings1344.github.io/pickproof/) and click **Connect wallet**.
5. **Just looking?** Open [Verify round #3](https://kings1344.github.io/pickproof/#/verify/3). No wallet needed: it fetches the beacon from drand and reruns the draw in your browser.
6. **Run your own draw:** Create round (1 slot, 3 minutes of registration), enter from two wallets, then after 3 minutes click **Close registration**. About 30 seconds later the beacon is published: the relayer delivers it, or click **Deliver the beacon** yourself (the chain checks its signature, so nobody can fake it). Then **Run the draw** and **Verify**.

## Status

| Item | Status |
|---|---|
| fairdraw package | Done. 10 Gno tests pass. Fixed vector reproduced in Python; the JS port matches Go on 150 random cases. |
| PickProof realm | Done and deployed on Onyx. 7 realm tests pass on the Gno VM, including a real drand beacon and a tampered one. |
| drand randomness | Uses `r/drand` from [gnolang/gno#6268](https://github.com/gnolang/gno/pull/6268) (open PR), deployed into this namespace. A real evmnet beacon was verified on-chain on Onyx (round #3). |
| Web app | Live on GitHub Pages. Explore, Round, Create, My entries, Results, Verify, Developer. Used end to end with Adena on Onyx. |
| Browser verifier | Done. Verified round #3 against the live drand network. Test suite covers honest rounds and five kinds of tampering. |
| CLI verifier (`verify/`) | Done. Passes honest rounds and catches tampering. |
| Relayer | Done. `gnodrand`, built against Onyx's gno version, delivered round #5's beacon automatically. Optional: anyone can also deliver a beacon from the round page. |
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

Onyx runs gno v1.7.1: build `gnokey` and `gnodrand` from that tag, or transactions fail with "non-canonical encoding". New packages are parked until Onyx's approval bot enables them (usually within minutes; a package waits for its imports).

```sh
ONYX="-chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443"
for pkg in p/$NS/drand r/$NS/drand p/$NS/fairdraw r/$NS/pickproof; do
  gnokey maketx addpkg -pkgdir ./gno.land/$pkg -pkgpath gno.land/$pkg/v0 \
    -gas-fee 2000000ugnot -gas-wanted 80000000 -broadcast $ONYX pp
done
GNODRAND_PASSWORD=... gnodrand -key pp -chain-id onyx-1 \
  -remote https://rpc.onyx.testnets.gno.land:443 -pkgpath gno.land/r/$NS/drand/v0
```

The web app is `web/` as is, on any static host. This repo publishes it with `git subtree push --prefix web origin gh-pages`.

| Deployment | Value |
|---|---|
| Network | Gno.land Onyx testnet (`onyx-1`) |
| pickproof realm | [`gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/pickproof/v0`](https://onyx.testnets.gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/pickproof/v0) |
| fairdraw package | [`gno.land/p/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/fairdraw/v0`](https://onyx.testnets.gno.land/p/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/fairdraw/v0) |
| drand realm | [`gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/drand/v0`](https://onyx.testnets.gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/drand/v0) |
| Web app | https://kings1344.github.io/pickproof/ |

### Verify a round

In the app: **Verify**, then enter the round number. From the command line:

```sh
gnokey query vm/qeval -remote https://rpc.onyx.testnets.gno.land:443 \
  -data "gno.land/r/$NS/pickproof/v0.RoundJSON(\"3\")" > round.txt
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

drand verification on Gno is by albttx ([gno-drand](https://github.com/albttx/gno-drand), upstreaming in [gnolang/gno#6268](https://github.com/gnolang/gno/pull/6268)). It is copied in by `scripts/copy-drand.sh`, not committed here.

PickProof is an entry in the Gnome Tavern hackathon.
