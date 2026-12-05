# Security

## Threats and defences

| Threat | Defence | What's left |
|---|---|---|
| Organiser picks winners | Organiser has no function after `CreateRound`. Order comes only from fairdraw + verified drand. | None known |
| Organiser edits entries after close | List hashed and frozen at `Close`; no remove/edit function exists | None known |
| Organiser changes slots/deposit/deadlines | Rules have no setter; set once in `CreateRound` | None known |
| Organiser reruns the draw | `Draw` runs only from `AwaitingRandomness`; state then moves on, never back | None known |
| Organiser cancels a bad result | No organiser cancel. `CancelStuck` only before a draw, only after 24 h with no beacon | None known |
| Organiser withdraws pooled deposits | `Withdraw` pays each caller only what `Owed` computes for them | None known |
| Predictable randomness | drand round pinned ≥ 30 s after the freeze; no block data used | See block-time note in RANDOMNESS.md |
| Fake or replayed beacon | r/drand verifies BLS signature for the exact requested round; per-request derivation binds the realm and request id | None known |
| Randomness for the wrong round | Seed binds round id and the frozen list's hash | None known |
| Duplicate entry | One entry per address per round (checked in `Enter`) | Sybil: one wallet ≠ one person |
| Wrong or missing payment | `IsUserCall()` + exact `OriginSend()` amount, as the Gno docs recommend for push payments | None known |
| Repeated claim / claim after expiry | Claim only from `offered`, only before the deadline | None known |
| Waitlist skipped or reordered | `Advance` offers strictly the next positions in the recorded order | None known |
| Repeated withdrawal | Withdrawn flag set before sending | None known |
| Mass payout failure | No mass payouts; each entrant pulls their own | None known |
| Stuck funds (no relayer) | `CancelStuck` after 24 h refunds everyone | Funds wait up to 24 h |
| Markdown/HTML injection | Text inputs stripped of newlines, `\|`, `<>`, `[]` and backticks and length-capped. JSON output escapes control characters. The web app escapes everything it renders. | None known |
| Gas exhaustion | Max 500 entries/slots per round; lists paged at 50 | Large rounds cost more gas to close and draw |

## Accounting

- Realm balance per round = deposit × entries.
- Payouts:
  - **Completed:** refunds to everyone except expired offers. Forfeits are split between claimed winners (integer division; the remainder goes to the first claimed winner). If no one claimed, everyone is refunded.
  - **Cancelled:** everyone is refunded.
- Payouts sum to exactly the deposits taken; this was checked in simulation.
- Deposits are capped at 1,000,000 GNOT and entries at 500, so totals stay far below int64 limits.

## Known limitations

- Sybil resistance is economic only (the deposit). There is no proof of personhood.
- The realm can't enforce off-chain delivery of the prize or the eligibility note.
- Not audited. `gno test` and on-chain runs are still pending (see README status).
- r/drand is from an open, unmerged PR.
