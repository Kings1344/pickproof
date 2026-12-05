# Architecture

PickProof has four parts. The realm is the source of truth; nothing outside it decides who wins.

```
 web app (browser) ──reads: abci_query vm/qeval(_json)──▶ node ──▶ r/<ns>/pickproof ──imports──▶ p/<ns>/fairdraw
        │                                                              │
        └──writes: Adena DoContract /vm.m_call ──────────────────────▶│──cross-call──▶ r/<ns>/drand ◀── relayer (gnodrand)
                                                                                         │ verifies BLS (BN254)
 verify/ (CLI) and web Verify page ──fetch beacon──▶ drand HTTP API (evmnet)            ▼
                                   ──read RoundJSON──▶ node                         p/<ns>/drand
```

## fairdraw (`gno.land/p/<ns>/fairdraw/v0`)

A pure package with no state and no chain calls.

| Function | Does |
|---|---|
| `EntriesHash(entries)` | Commitment to the frozen list, in order, length-prefixed |
| `Seed(randomness, roundID, entriesHash)` | Domain-separated seed |
| `NewStream(seed)`, `Below(n)` | SHA-256 counter stream; unbiased integer in [0, n) by rejection sampling |
| `Order(seed, n)` | Fisher–Yates permutation |
| `Draw(randomness, roundID, entries, slots)` | All of the above; returns `Result{Seed, Ordered, Slots}` with `Winners()` / `Waitlist()` |

The same file compiles as Go (the verifier copies it verbatim via `make sync`), and `web/js/fairdraw.js` is a tested port.

## PickProof realm (`gno.land/r/<ns>/pickproof/v0`)

| File | Contents |
|---|---|
| `state.gno` | `Round` struct, `State` enum and the only allowed transitions, slot states, limits, storage |
| `rounds.gno` | `CreateRound`, `Close`, validation, helpers |
| `entries.gno` | `Enter` (payment check: `IsUserCall` + exact `OriginSend`), per-user index |
| `randomness.gno` | `Draw` (reads r/drand), `CancelStuck` |
| `claims.gno` | `Claim`, `Advance` (expiry + promotion in recorded order) |
| `settlement.gno` | `complete`, `Withdraw`, `Owed` |
| `json.gno` | `RoundJSON`, `RoundsJSON`, `EntriesOfJSON` for the app and verifiers |
| `render.gno` | Gnoweb pages |

### Who can call what

| Function | Caller | Gate |
|---|---|---|
| CreateRound | anyone (becomes organiser) | valid config |
| Enter | wallet, direct call | open, before RegEnd, exact deposit, not entered |
| Close | anyone | open, after RegEnd |
| Draw | anyone | awaiting randomness, beacon delivered |
| CancelStuck | anyone | awaiting randomness, no beacon 24 h after Close |
| Claim | the offered entrant | claiming, before deadline |
| Advance | anyone | claiming, after deadline |
| Withdraw | any entrant | completed or cancelled, not withdrawn, amount > 0 |

The organiser has no function of their own after creation.

## r/drand

The realm from gnolang/gno#6268, copied into your namespace:
- `Request` / `RequestAfter` pins a future evmnet round.
- `Submit` (permissionless) verifies the beacon's BLS signature with the `crypto/bn254` natives and stores it.
- `Get` returns SHA-256(beacon ‖ requester ‖ ":" ‖ id).

## Web app (`web/`)

Plain ES modules, no build step, so it can be hosted anywhere static.

| Module | Role |
|---|---|
| `config.js` | Network and paths, overridable with `?rpc=&chain=&realm=` |
| `gno.js` | `abci_query` reads (`vm/qeval_json`, falling back to `vm/qeval`) |
| `wallet.js` | Adena: `AddEstablish`, `GetAccount`, `SwitchNetwork`/`AddNetwork`, `On`, `DoContract` |
| `fairdraw.js`, `verify.js` | Browser recomputation |
| `app.js` | Pages and routing |

The app never computes winners for display. It shows the realm's order, and recomputes only on the Verify page.
