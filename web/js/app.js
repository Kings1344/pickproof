import { CONFIG, resetConfig } from "./config.js";
import { realm, drandReady } from "./gno.js";
import { wallet, hasAdena, connect, restore, disconnect, switchNetwork, wrongNetwork, call, onWalletChange, returnedString } from "./wallet.js";
import { verifyRound, OUTCOME, fetchBeacon } from "./verify.js";

const main = document.getElementById("main");

// ---------- helpers ----------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const short = (a) => (a && a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-5)}` : a || "");
const now = () => Math.floor(Date.now() / 1000);

function gnot(ugnot) {
  const n = Number(ugnot || 0);
  if (n === 0) return "Free";
  const whole = Math.floor(n / 1e6);
  const frac = String(n % 1e6).padStart(6, "0").replace(/0+$/, "");
  return `${whole}${frac ? "." + frac : ""} GNOT`;
}
function when(unix) {
  if (!unix) return "–";
  return new Date(unix * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
function until(unix) {
  const d = unix - now();
  const abs = Math.abs(d);
  const txt = abs < 90 ? `${abs}s` : abs < 5400 ? `${Math.round(abs / 60)} min` : abs < 129600 ? `${Math.round(abs / 3600)} h` : `${Math.round(abs / 86400)} days`;
  return d >= 0 ? `in ${txt}` : `${txt} ago`;
}
function txRef(hash) {
  if (!hash) return "";
  if (CONFIG.txExplorer) return `<a href="${esc(CONFIG.txExplorer.replace("{hash}", encodeURIComponent(hash)))}" target="_blank" rel="noopener">view transaction</a>`;
  return `<span class="mono">${esc(hash)}</span>`;
}

function toast(html, kind = "", ms = 7000) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `<p>${html}</p>`;
  document.getElementById("toasts").append(el);
  if (ms) setTimeout(() => el.remove(), ms);
  return el;
}

function errorBox(e, what) {
  return `<div class="notice bad"><p><b>Couldn't load ${esc(what)}.</b> ${esc(e.message || e)}</p>
    <p class="muted">Reading from <span class="mono">${esc(CONFIG.rpcUrl)}</span>, realm <span class="mono">${esc(CONFIG.realmPath)}</span>.</p></div>`;
}

// Runs one realm call through Adena and reports exactly what happened.
async function act(btn, label, func, args, sendUgnot = 0, pkgPath) {
  btn.disabled = true;
  const pending = toast(`${esc(label)}: confirm in Adena…`, "", 0);
  try {
    const res = await call(func, args, sendUgnot, pkgPath);
    pending.remove();
    toast(`${esc(label)}: done. ${txRef(res.hash)}`, "ok", 12000);
    return res;
  } catch (e) {
    pending.remove();
    toast(`${esc(label)} failed: ${esc(e.message || e)}`, "bad", 12000);
    return null;
  } finally {
    btn.disabled = false;
  }
}

function needWallet() {
  if (!hasAdena()) {
    return `<div class="empty"><p>You need the Adena wallet to do this.</p><a class="btn primary" href="https://adena.app" target="_blank" rel="noopener">Install Adena</a></div>`;
  }
  return `<div class="empty"><p>Connect your wallet to see this page.</p><button class="btn primary" data-connect>Connect wallet</button></div>`;
}

// ---------- wallet UI ----------
function renderWallet() {
  const box = document.getElementById("walletbox");
  if (!hasAdena()) {
    box.innerHTML = `<a class="btn small" href="https://adena.app" target="_blank" rel="noopener">Install Adena</a>`;
  } else if (wallet.connected) {
    box.innerHTML = `<span class="mono" title="${esc(wallet.address)}">${esc(short(wallet.address))}</span>
      <button class="btn small" data-disconnect>Disconnect</button>`;
  } else {
    box.innerHTML = `<button class="btn small primary" data-connect>Connect wallet</button>`;
  }
  const warn = document.getElementById("netwarn");
  if (wrongNetwork()) {
    warn.hidden = false;
    warn.innerHTML = `<span>Adena is on <b>${esc(wallet.chainId)}</b>. PickProof runs on <b>${esc(CONFIG.chainId)}</b>; transactions are blocked until you switch.</span>
      <button class="btn small primary" data-switch>Switch to ${esc(CONFIG.chainId)}</button>`;
  } else {
    warn.hidden = true;
  }
}

document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("[data-connect],[data-disconnect],[data-switch]");
  if (!t) return;
  try {
    if (t.hasAttribute("data-connect")) await connect();
    if (t.hasAttribute("data-disconnect")) disconnect();
    if (t.hasAttribute("data-switch")) await switchNetwork();
  } catch (e) {
    toast(esc(e.message || e), "bad");
  }
});

onWalletChange(() => {
  renderWallet();
  route();
});

// ---------- pages ----------
const STATE_TEXT = {
  RegistrationOpen: "Registration open",
  AwaitingRandomness: "Awaiting randomness",
  Claiming: "Claiming",
  Completed: "Completed",
  Cancelled: "Cancelled",
};
const stateBadge = (s) => `<span class="state ${esc(s)}">${esc(STATE_TEXT[s] || s)}</span>`;

function roundRow(r) {
  const closing =
    r.state === "RegistrationOpen" ? (r.regEnd > now() ? `closes ${until(r.regEnd)}` : "registration over") : r.state === "Claiming" ? `claims due ${until(r.deadline)}` : "";
  return `<a class="round-row" href="#/round/${esc(r.id)}">
    <div><div class="t">${esc(r.title)}</div>
      <div class="sub">#${esc(r.id)}${r.category ? `, ${esc(r.category)}` : ""}${closing ? `, ${esc(closing)}` : ""}</div></div>
    <div class="n">${esc(r.entries)}<small>entries</small></div>
    <div class="n">${esc(r.slots)}<small>slots</small></div>
    <div>${stateBadge(r.state)}</div></a>`;
}

async function pageExplore() {
  main.innerHTML = `
    <section class="hero">
      <div>
        <h1>Fair draws for scarce slots. Provable, not promised.</h1>
        <p>Create transparent allocation rounds, let participants enter, and generate verifiable winners through rules enforced on Gno.land.</p>
        <div class="actions"><a class="btn primary" href="#rounds">Explore rounds</a><a class="btn" href="#/create">Create a round</a></div>
      </div>
      <ol class="steps" aria-label="How a round works">
        <li><div><b>Rules are fixed</b><span>Slots, deposit and deadlines can't change once the round exists.</span></div></li>
        <li><div><b>Entries freeze</b><span>When registration closes, the list is hashed and locked.</span></div></li>
        <li><div><b>drand picks the order</b><span>A beacon published after the freeze, checked on-chain.</span></div></li>
        <li><div><b>Anyone can recompute it</b><span>Same inputs, same winners, same waitlist.</span></div></li>
      </ol>
    </section>
    <h2 id="rounds">Rounds</h2>
    <div class="rounds" id="list"><p class="loading">Loading rounds from ${esc(CONFIG.chainName)}…</p></div>`;
  const list = document.getElementById("list");
  try {
    const data = await realm.rounds(0, 50);
    list.innerHTML = data.rounds.length
      ? data.rounds.map(roundRow).join("")
      : `<div class="empty"><p>No rounds yet. Be the first to run a fair draw.</p><a class="btn primary" href="#/create">Create a round</a></div>`;
  } catch (e) {
    list.innerHTML = errorBox(e, "rounds");
  }
}

function nextStepFor(r, me) {
  const t = now();
  const mine = me ? myPosition(r, me) : -1;
  const slot = mine >= 0 ? r.slotStates[mine] : "";
  switch (r.state) {
    case "RegistrationOpen":
      if (t < r.regEnd) {
        if (me && r.entries.includes(me)) return { text: `You're in. Entries freeze ${until(r.regEnd)}.` };
        return { text: `Registration closes ${until(r.regEnd)}. Entering ${r.deposit > 0 ? `locks a refundable ${gnot(r.deposit)} deposit` : "is free"}.`, action: ["Enter round", "Enter", [r.id], r.deposit] };
      }
      return { text: "Registration is over. Anyone can close it: that freezes the entries and requests the drand beacon.", action: ["Close registration", "Close", [r.id]] };
    case "AwaitingRandomness":
      if (t > r.closedAt + 86400) return { text: "The beacon never arrived within 24 hours. Anyone can cancel the round; every deposit is refunded.", action: ["Cancel and refund", "CancelStuck", [r.id]] };
      return { text: `Waiting for drand round ${r.drandRound}. Once a relayer delivers it, anyone can run the draw.`, action: ["Run the draw", "Draw", [r.id]], check: true };
    case "Claiming":
      if (t > r.deadline) return { text: "The claim deadline has passed. Anyone can move unclaimed slots to the next people in the queue.", action: ["Promote the waitlist", "Advance", [r.id]] };
      if (slot === "offered") return { text: `You've been offered a slot. Claim it before ${when(r.deadline)} or it passes to the next person.`, action: ["Claim my slot", "Claim", [r.id]] };
      if (slot === "claimed") return { text: "You hold a slot. Your deposit comes back when the round completes." };
      return { text: `Offered entrants have until ${when(r.deadline)} (${until(r.deadline)}) to claim.` };
    case "Completed":
    case "Cancelled":
      return { text: r.state === "Cancelled" ? `Cancelled: ${r.cancelReason}. Every deposit is refundable.` : "This round is complete.", withdraw: true };
  }
  return { text: "" };
}

function myPosition(r, me) {
  return (r.order || []).indexOf(me);
}

async function pageRound(id) {
  main.innerHTML = `<p class="loading">Loading round #${esc(id)}…</p>`;
  let r;
  let mine = null;
  try {
    r = await realm.round(id);
    if (wallet.connected) {
      const list = await realm.entriesOf(wallet.address).catch(() => []);
      mine = list.find((x) => x.id === r.id) || null;
    }
  } catch (e) {
    main.innerHTML = errorBox(e, `round #${id}`);
    return;
  }
  const me = wallet.connected ? wallet.address : "";
  const step = nextStepFor(r, me);
  const offeredCount = r.slotStates ? r.slotStates.filter((s) => s !== "waitlist").length : 0;

  const stubs = (r.order || [])
    .map((a, i) => {
      const s = r.slotStates[i] || "waitlist";
      const label = { offered: "offered", claimed: "won", expired: "expired", waitlist: "waitlist" }[s];
      const divider = i === offeredCount && offeredCount < r.order.length ? `<li class="divider" aria-hidden="true">Waitlist, in order</li>` : "";
      return `${divider}<li class="stub ${s} ${a === me ? "me" : ""}" style="--i:${Math.min(i, 30)}"><span class="pos">${i + 1}</span><span class="who">${esc(a)}</span><span class="slot">${label}${r.offerBatch?.[i] > 1 ? ` (promoted)` : ""}</span></li>`;
    })
    .join("");

  const entriesList = (r.entries || [])
    .map((a) => `<li class="mono">${esc(a)}${a === me ? " <b>(you)</b>" : ""}</li>`)
    .join("");

  main.innerHTML = `
    <div class="round-head">
      <div><h1>${esc(r.title)}</h1>
        <p class="muted">Round #${esc(r.id)}${r.category ? `, ${esc(r.category)}` : ""}. Organiser <span class="mono" title="${esc(r.organiser)}">${esc(short(r.organiser))}</span></p></div>
      ${stateBadge(r.state)}
    </div>
    <div class="cols">
      <div>
        <div class="next"><p>${esc(step.text)}</p><div class="actions" id="act"></div></div>
        ${r.description ? `<p>${esc(r.description)}</p>` : ""}
        <section class="panel" id="results">
          ${
            r.order && r.order.length
              ? `<h2>${r.needsDraw ? "Draw result" : "Allocation"}</h2>
                 <p class="muted">${r.needsDraw ? `Ordered by drand round ${esc(r.drandRound)}. The first ${esc(r.slots)} were offered slots; anyone unclaimed is replaced by the next in line.` : "Entries didn't exceed slots, so everyone was offered a slot in registration order. No draw was needed."}</p>
                 <ol class="stubs reveal">${stubs}</ol>`
              : `<h2>Entries (${(r.entries || []).length})</h2>
                 ${entriesList ? `<ol class="muted">${entriesList}</ol>` : `<p class="muted">No entries yet.</p>`}`
          }
        </section>
      </div>
      <aside>
        <section class="panel"><h2>Rules</h2>
          <dl class="facts">
            <dt>Slots</dt><dd>${esc(r.slots)}</dd>
            <dt>Entries</dt><dd>${esc((r.entries || []).length)}</dd>
            <dt>Minimum</dt><dd>${r.minEntries ? esc(r.minEntries) + " entries" : "none"}</dd>
            <dt>Deposit</dt><dd>${esc(gnot(r.deposit))}${r.deposit ? " <small class='muted'>(refundable)</small>" : ""}</dd>
            <dt>Closes</dt><dd>${esc(when(r.regEnd))}</dd>
            <dt>Claim window</dt><dd>${esc(Math.round(r.claimWindow / 60))} min per offer</dd>
            ${r.eligibility ? `<dt>Eligibility</dt><dd>${esc(r.eligibility)}</dd>` : ""}
          </dl>
          ${r.deposit ? `<p class="muted" style="margin-top:1rem">You get the deposit back unless you're offered a slot and don't claim it in time. Forfeited deposits are shared by the winners who claimed.</p>` : ""}
        </section>
        <section class="panel"><h2>Proof</h2>
          <dl class="facts">
            <dt>Entries hash</dt><dd class="mono">${r.entriesHash ? esc(r.entriesHash.slice(0, 20)) + "…" : "set at close"}</dd>
            <dt>Randomness</dt><dd>${r.needsDraw ? `drand round ${esc(r.drandRound)}` : r.entriesHash ? "not needed" : "requested at close"}</dd>
            <dt>Seed</dt><dd class="mono">${r.seed ? esc(r.seed.slice(0, 20)) + "…" : "–"}</dd>
          </dl>
          <div class="actions"><a class="btn small" href="#/verify/${esc(r.id)}">Verify this round</a>
          <a class="btn small" href="${esc(CONFIG.gnowebUrl)}/${esc(CONFIG.realmPath.replace(/^gno\.land\//, ""))}:${esc(r.id)}" target="_blank" rel="noopener">View on Gnoweb</a></div>
        </section>
        ${mine ? `<section class="panel"><h2>Your entry</h2><dl class="facts">
          <dt>Position</dt><dd>${mine.position ? esc(mine.position) : "set by the draw"}</dd>
          <dt>Status</dt><dd>${esc(mine.slot || "entered")}</dd>
          <dt>Refund</dt><dd>${mine.withdrawn ? "withdrawn" : esc(gnot(mine.owed))}</dd></dl></section>` : ""}
      </aside>
    </div>`;

  const actBox = document.getElementById("act");
  const addBtn = (label, func, args, send = 0, primary = true) => {
    const b = document.createElement("button");
    b.className = `btn ${primary ? "primary" : ""}`;
    b.textContent = label;
    b.addEventListener("click", async () => {
      if (!wallet.connected) {
        try {
          await connect();
        } catch (e) {
          toast(esc(e.message || e), "bad");
          return;
        }
      }
      if (send > 0 && !confirm(`${label} sends ${gnot(send)} to the PickProof realm as a refundable deposit. Continue?`)) return;
      const res = await act(b, label, func, args, send);
      if (res) pageRound(id);
    });
    actBox.append(b);
    return b;
  };

  if (step.action) {
    const [label, func, args, send] = step.action;
    const b = addBtn(label, func, args, send || 0);
    if (step.check) {
      drandReady(r.requestId).then((ready) => {
        if (ready === false) {
          b.disabled = true;
          b.title = "The beacon hasn't been delivered yet";
          const p = document.createElement("span");
          p.className = "muted";
          p.textContent = "Beacon not delivered yet. A relayer usually does this within a minute. You can also deliver it yourself: the chain checks its signature, so nobody can fake it.";
          const d = document.createElement("button");
          d.className = "btn";
          d.textContent = "Deliver the beacon";
          d.addEventListener("click", async () => {
            if (!wallet.connected) return connect().then(() => pageRound(id));
            let sig;
            try {
              sig = (await fetchBeacon(r.drandRound)).signature;
            } catch (_) {
              toast(`drand round ${esc(r.drandRound)} isn't published yet. Try again in a few seconds.`, "bad", 8000);
              return;
            }
            const res = await act(d, "Deliver the beacon", "Submit", [r.drandRound, sig], 0, CONFIG.drandRealmPath);
            if (res) pageRound(id);
          });
          actBox.append(d, p);
        }
      });
    }
  }
  if (step.withdraw) {
    if (!wallet.connected) {
      actBox.innerHTML = `<button class="btn" data-connect>Connect to check your refund</button>`;
    } else if (mine && !mine.withdrawn && mine.owed > 0) {
      addBtn(`Withdraw ${gnot(mine.owed)}`, "Withdraw", [r.id]);
    } else if (mine && mine.withdrawn) {
      actBox.innerHTML = `<span class="muted">You've withdrawn your payout.</span>`;
    } else if (mine) {
      actBox.innerHTML = `<span class="muted">Nothing to withdraw for your address.</span>`;
    }
  }
}

const CATEGORIES = ["Whitelist", "Event tickets", "Grant shortlist", "Giveaway", "Early access", "Community reward", "Other"];

function toUgnot(text) {
  const m = String(text).trim().match(/^(\d{1,7})(?:\.(\d{1,6}))?$/);
  if (!m) return NaN;
  return Number(m[1]) * 1e6 + Number((m[2] || "").padEnd(6, "0"));
}

function pageCreate() {
  main.innerHTML = `
    <h1>Create a round</h1>
    <p class="muted">Everything here is fixed once you submit. After that you have no special power over the round: closing, drawing and promotions are open to anyone, on schedule.</p>
    <form class="grid" id="f" novalidate>
      <label class="full">Round name <input name="title" maxlength="80" required placeholder="Gno builders whitelist, December"><span class="err" data-err="title"></span></label>
      <label class="full">Description <small>What winners get and how you'll deliver it.</small><textarea name="description" maxlength="400"></textarea></label>
      <label>Category <select name="category">${CATEGORIES.map((c) => `<option>${c}</option>`).join("")}</select></label>
      <label>Slots <input name="slots" type="number" min="1" max="500" value="3" required><span class="err" data-err="slots"></span></label>
      <label>Registration lasts <small>minutes</small><input name="reg" type="number" min="1" max="43200" value="60" required><span class="err" data-err="reg"></span></label>
      <label>Each claim window <small>minutes</small><input name="claim" type="number" min="1" max="10080" value="60" required><span class="err" data-err="claim"></span></label>
      <label>Entry deposit <small>GNOT, refundable. 0 for free.</small><input name="deposit" inputmode="decimal" value="1"><span class="err" data-err="deposit"></span></label>
      <label>Minimum entries <small>Below this the round cancels with refunds. 0 for none.</small><input name="min" type="number" min="0" max="500" value="0"><span class="err" data-err="min"></span></label>
      <label class="full">Eligibility note <small>Shown publicly. The realm doesn't enforce it.</small><input name="elig" maxlength="200" placeholder="One entry per builder. Must hold a Gno address."></label>
      <div class="summary" id="sum"></div>
      <div class="full actions"><button class="btn primary" type="submit">Create round</button><span class="muted">No organiser bond: once created, the organiser has no action left to fail at.</span></div>
    </form>`;
  const f = document.getElementById("f");
  const read = () => {
    const d = Object.fromEntries(new FormData(f));
    return {
      title: d.title.trim(),
      description: d.description.trim(),
      category: d.category,
      eligibility: d.elig.trim(),
      slots: Number(d.slots),
      min: Number(d.min),
      deposit: toUgnot(d.deposit),
      reg: Number(d.reg),
      claim: Number(d.claim),
    };
  };
  const validate = (v) => {
    const e = {};
    if (!v.title) e.title = "Give the round a name.";
    if (!Number.isInteger(v.slots) || v.slots < 1 || v.slots > 500) e.slots = "Between 1 and 500.";
    if (!Number.isInteger(v.reg) || v.reg < 1 || v.reg > 43200) e.reg = "Between 1 minute and 30 days (43200).";
    if (!Number.isInteger(v.claim) || v.claim < 1 || v.claim > 10080) e.claim = "Between 1 minute and 7 days (10080).";
    if (!Number.isFinite(v.deposit) || v.deposit < 0) e.deposit = "A number like 1 or 0.5, up to 6 decimals.";
    if (!Number.isInteger(v.min) || v.min < 0 || v.min > 500) e.min = "Between 0 and 500.";
    return e;
  };
  const showSummary = () => {
    const v = read();
    document.getElementById("sum").innerHTML = `<b>What entrants agree to:</b> ${v.deposit > 0 ? `lock ${esc(gnot(v.deposit))} each, refunded unless they're offered a slot and miss the claim window.` : "no deposit."}
      Registration ends ${esc(Number.isFinite(v.reg) ? until(now() + v.reg * 60) : "–")}. Creating the round costs only the network fee.`;
  };
  f.addEventListener("input", showSummary);
  showSummary();
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = read();
    const errs = validate(v);
    f.querySelectorAll("[data-err]").forEach((el) => (el.textContent = errs[el.dataset.err] || ""));
    if (Object.keys(errs).length) return;
    if (!wallet.connected) {
      try {
        await connect();
      } catch (e) {
        toast(esc(e.message || e), "bad");
        return;
      }
    }
    const btn = f.querySelector("button[type=submit]");
    const res = await act(btn, "Create round", "CreateRound", [v.title, v.description, v.category, v.eligibility, v.slots, v.min, v.deposit, v.reg, v.claim]);
    if (!res) return;
    const newId = returnedString(res.data);
    location.hash = newId ? `#/round/${newId}` : "#/";
  });
}

async function pageMe() {
  main.innerHTML = `<h1>My entries</h1><div id="me"></div>`;
  const box = document.getElementById("me");
  if (!wallet.connected) {
    box.innerHTML = needWallet();
    return;
  }
  box.innerHTML = `<p class="loading">Loading entries for ${esc(short(wallet.address))}…</p>`;
  try {
    const list = await realm.entriesOf(wallet.address);
    if (!list.length) {
      box.innerHTML = `<div class="empty"><p>This address hasn't entered any rounds.</p><a class="btn primary" href="#/">Find a round</a></div>`;
      return;
    }
    box.innerHTML = `<table class="plain"><thead><tr><th>Round</th><th>Round state</th><th>Your position</th><th>Your status</th><th>Refund</th></tr></thead><tbody>
      ${list
        .slice()
        .reverse()
        .map(
          (x) => `<tr><td><a href="#/round/${esc(x.id)}">${esc(x.title)}</a> <span class="muted">#${esc(x.id)}</span></td>
          <td>${stateBadge(x.state)}</td><td>${x.position ? esc(x.position) : "–"}</td>
          <td>${esc(x.slot || (x.state === "Cancelled" ? "refund due" : "entered"))}</td>
          <td>${x.withdrawn ? "withdrawn" : x.owed ? esc(gnot(x.owed)) + " ready" : "–"}</td></tr>`,
        )
        .join("")}</tbody></table>`;
  } catch (e) {
    box.innerHTML = errorBox(e, "your entries");
  }
}

async function pageResults() {
  main.innerHTML = `<h1>Results</h1><p class="muted">Rounds that have been drawn or allocated. Open one to see winners and the waitlist, or verify it.</p><div class="rounds" id="list"><p class="loading">Loading…</p></div>`;
  const list = document.getElementById("list");
  try {
    const data = await realm.rounds(0, 50);
    const done = data.rounds.filter((r) => r.state === "Claiming" || r.state === "Completed");
    list.innerHTML = done.length
      ? done.map(roundRow).join("")
      : `<div class="empty"><p>No round has been drawn yet.</p></div>`;
  } catch (e) {
    list.innerHTML = errorBox(e, "results");
  }
}

async function pageVerify(id) {
  main.innerHTML = `
    <h1>Verify a draw</h1>
    <p class="muted">This recomputes the result in your browser. It fetches the drand beacon from the drand network, not from the realm, then reruns the same algorithm and compares.</p>
    <form class="actions" id="vf"><label style="flex:1;max-width:260px">Round number <input name="id" inputmode="numeric" value="${esc(id || "")}" required></label><button class="btn primary" style="align-self:end">Verify</button></form>
    <div id="out"></div>`;
  const out = document.getElementById("out");
  const run = async (raw) => {
    const rid = (String(decodeURIComponent(raw)).match(/\d+/) || [""])[0];
    if (!rid) {
      out.innerHTML = `<p class="muted">Enter a round number, like 3.</p>`;
      return;
    }
    out.innerHTML = `<p class="loading">Recomputing round #${esc(rid)}…</p>`;
    let r;
    try {
      r = await realm.round(rid);
    } catch (e) {
      out.innerHTML = errorBox(e, `round #${rid}`);
      return;
    }
    const res = await verifyRound(r);
    const cls = res.outcome === OUTCOME.VERIFIED ? "ok" : res.outcome === OUTCOME.FAILED ? "no" : "part";
    const icon = { pass: "✓", fail: "✕", skip: "–" };
    out.innerHTML = `
      <p class="verdict ${cls}">${esc(res.outcome)}</p>
      <p class="muted">Round #${esc(r.id)}: ${esc(r.title)}. ${esc(STATE_TEXT[r.state] || r.state)}.</p>
      <ul class="checks">${res.checks.map((x) => `<li class="${x.status}"><span class="i">${icon[x.status]}</span><span>${esc(x.name)}</span><span class="d">${esc(x.detail)}</span></li>`).join("")}</ul>
      ${res.outcome === OUTCOME.NO_PROOF ? `<p class="muted">Every other check passed, but the beacon couldn't be fetched from drand, so the randomness itself is unconfirmed here. The command-line verifier in the repo runs the same check.</p>` : ""}
      <a class="btn small" href="#/round/${esc(r.id)}">Open round</a>`;
  };
  document.getElementById("vf").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const rid = (String(new FormData(ev.target).get("id")).match(/\d+/) || [""])[0];
    if (rid) location.hash = `#/verify/${rid}`;
  });
  if (id) run(id);
}

function pageDev() {
  const realmUrl = `${CONFIG.gnowebUrl}/${CONFIG.realmPath.replace(/^gno\.land\//, "")}`;
  main.innerHTML = `<div class="prose">
    <h1>Developer</h1>
    <p>PickProof's selection logic lives in <b>fairdraw</b>, a stateless Gno package any realm can import. Give it 32 bytes of verified randomness, a round id and a frozen list; it returns one reproducible order. The first <i>slots</i> entries win, the rest form the waitlist.</p>
    <table class="plain"><tbody>
      <tr><th>Package</th><td class="mono">${esc(CONFIG.fairdrawPath)}</td></tr>
      <tr><th>Realm</th><td class="mono"><a href="${esc(realmUrl)}" target="_blank" rel="noopener">${esc(CONFIG.realmPath)}</a></td></tr>
      <tr><th>Randomness</th><td class="mono">${esc(CONFIG.drandRealmPath)}</td></tr>
      <tr><th>Network</th><td>${esc(CONFIG.chainName)} (<span class="mono">${esc(CONFIG.chainId)}</span>)</td></tr>
      ${CONFIG.repoUrl ? `<tr><th>Source</th><td><a href="${esc(CONFIG.repoUrl)}">${esc(CONFIG.repoUrl)}</a></td></tr>` : ""}
    </tbody></table>
    <h2>Use it from a realm</h2>
<pre>import "${esc(CONFIG.fairdrawPath)}"

// 1. Freeze your list. 2. Get verified randomness (e.g. r/drand). 3. Draw.
res := fairdraw.Draw(randomness, roundID, entries, slots)
winners  := res.Winners()   // first slots entries
waitlist := res.Waitlist()  // the rest, in queue order
seed     := res.Seed        // publish it so others can check</pre>
    <h2>How the order is computed</h2>
    <ol>
      <li><b>Commitment.</b> SHA-256( "fairdraw/v1" ‖ 0x00 ‖ u64(n) ‖ for each entry: u64(len) ‖ bytes ).</li>
      <li><b>Seed.</b> SHA-256( "fairdraw/v1" ‖ 0x00 ‖ u64(len(id)) ‖ id ‖ commitment ‖ randomness ).</li>
      <li><b>Stream.</b> Block <i>k</i> = SHA-256( seed ‖ u64(k) ), read as four big-endian u64 values.</li>
      <li><b>Unbiased index.</b> To pick in [0, m), draw u64 values and reject any below 2<sup>64</sup> mod m; return v mod m.</li>
      <li><b>Shuffle.</b> Fisher–Yates from the last index down: for i = n−1 … 1, swap i with an index picked in [0, i].</li>
    </ol>
    <p>u64 is 8 bytes big-endian; ‖ is concatenation. Strings are UTF-8.</p>
    <h2>Where PickProof's randomness comes from</h2>
    <p>At close, the realm asks r/drand for the first drand evmnet round published at least 30 seconds later. A relayer submits that beacon; r/drand checks its BLS signature on-chain (BN254 pairing) and derives a per-request value SHA-256(beacon ‖ requester ‖ ":" ‖ request id). Block height and timestamps are never used as randomness.</p>
    <h2>Read the data</h2>
<pre>RoundsJSON(offset, limit)   // list, newest first
RoundJSON("id")             // full record incl. entries, seed, order
EntriesOfJSON("g1…")        // one address across rounds</pre>
    <p>Query with <code>vm/qeval</code> (or <code>vm/qeval_json</code>) on the node, or call them from another realm.</p>
    <h2>Settings for this page</h2>
    <p class="muted">Reading from <span class="mono">${esc(CONFIG.rpcUrl)}</span>. To point this app at a local gnodev chain, open it with <code>?rpc=http://127.0.0.1:26657&amp;chain=dev&amp;gnoweb=http://127.0.0.1:8888</code>.</p>
    <button class="btn small" id="reset">Reset to defaults</button>
  </div>`;
  document.getElementById("reset").addEventListener("click", () => {
    resetConfig();
    location.href = location.pathname + "#/dev";
    location.reload();
  });
}

// ---------- router ----------
function route() {
  const h = location.hash.replace(/^#/, "") || "/";
  if (h === "rounds") return; // in-page anchor on Explore
  const [, page, arg] = h.split("/");
  const nav = { "": "explore", round: "explore", create: "create", me: "me", results: "results", verify: "verify", dev: "dev" }[page || ""];
  document.querySelectorAll("[data-nav]").forEach((a) => (a.dataset.nav === nav ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  window.scrollTo(0, 0);
  switch (page || "") {
    case "":
      return pageExplore();
    case "round":
      return pageRound(arg);
    case "create":
      return pageCreate();
    case "me":
      return pageMe();
    case "results":
      return pageResults();
    case "verify":
      return pageVerify(arg);
    case "dev":
      return pageDev();
    default:
      main.innerHTML = `<div class="empty"><p>That page doesn't exist.</p><a class="btn" href="#/">Go to Explore</a></div>`;
  }
}

window.addEventListener("hashchange", route);
document.getElementById("foot-net").textContent = `${CONFIG.chainName} (${CONFIG.chainId})`;
renderWallet();
route();
// Adena injects itself after load in some browsers: check again shortly.
let adenaTries = 0;
const adenaWait = setInterval(() => {
  adenaTries++;
  if (hasAdena() || adenaTries > 40) {
    clearInterval(adenaWait);
    restore().then(renderWallet);
  }
}, 250);
