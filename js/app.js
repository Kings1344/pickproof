import { CONFIG, resetConfig } from "./config.js";
import { realm, drandReady } from "./gno.js";
import { wallet, hasAdena, connect, restore, disconnect, switchNetwork, wrongNetwork, call, onWalletChange, returnedString } from "./wallet.js";
import { verifyRound, OUTCOME, fetchBeacon, DRAND_CHAIN_HASH } from "./verify.js";

const main = document.getElementById("main");

// ---------- helpers ----------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const short = (a) => (a && a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-5)}` : a || "");
const now = () => Math.floor(Date.now() / 1000);
const ARROW = `<span class="arr" aria-hidden="true">→</span>`;
// Page header: eyebrow, a two-line title whose second line carries the accent, and a lede.
const head = (eyebrow, line1, line2, lede) =>
  `<header class="page-head"><p class="eyebrow">${eyebrow}</p><h1>${line1}${line2 ? `<span class="accent-line">${line2}</span>` : ""}</h1>${lede ? `<p>${lede}</p>` : ""}</header>`;
const skel = (n = 3, label = "Loading") => `<div class="skel" role="status" aria-label="${label}">${"<span></span>".repeat(n)}</div>`;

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
function dur(min) {
  if (!Number.isFinite(min) || min <= 0) return "–";
  if (min < 60) return `${min}\u00a0min`;
  if (min < 1440) return `${+(min / 60).toFixed(1)}\u00a0h`;
  return `${+(min / 1440).toFixed(1)}\u00a0days`;
}
function txRef(hash) {
  if (!hash) return "";
  if (CONFIG.txExplorer) return `<a href="${esc(CONFIG.txExplorer.replace("{hash}", encodeURIComponent(hash)))}" target="_blank" rel="noopener">view transaction</a>`;
  return `<span class="mono">${esc(hash)}</span>`;
}
const copyVal = (v, shown) =>
  v ? `<span class="val"><span class="mono" title="${esc(v)}">${esc(shown ?? v)}</span><button class="copy" type="button" data-copy="${esc(v)}">Copy</button></span>` : `<span class="faint">–</span>`;

function toast(html, kind = "", ms = 7000) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `<p>${html}</p>`;
  document.getElementById("toasts").append(el);
  if (ms) setTimeout(() => el.remove(), ms);
  return el;
}

function errorBox(e, what) {
  return `<div class="notice bad"><p><b>Couldn't load ${esc(what)}.</b></p>
    <p class="detail">${esc(e.message || e)}</p>
    <p class="muted"><small>Reading from <span class="mono">${esc(CONFIG.rpcUrl)}</span>, realm <span class="mono break">${esc(CONFIG.realmPath)}</span>.</small></p></div>`;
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

function needWallet(what) {
  if (!hasAdena()) {
    return `<div class="empty"><h3>Connect your wallet</h3><p>PickProof uses the Adena wallet to read your address and sign transactions. Don't have it yet? <a href="https://adena.app" target="_blank" rel="noopener">Install Adena</a>.</p><button class="btn primary" data-connect>Connect wallet</button></div>`;
  }
  return `<div class="empty"><h3>Connect your wallet</h3><p>Connect Adena to see ${esc(what)}.</p><button class="btn primary" data-connect>Connect wallet</button></div>`;
}

// ---------- wallet + shell UI ----------
function renderWallet() {
  const box = document.getElementById("walletbox");
  if (!hasAdena()) {
    box.innerHTML = `<button class="btn small deep" data-connect>Connect wallet</button>`;
  } else if (wallet.connected) {
    box.innerHTML = `<span class="acct ${wrongNetwork() ? "wrong" : ""}" title="${esc(wallet.address)} on ${esc(wallet.chainId)}"><span class="dot"></span>${esc(short(wallet.address))}</span>
      <button class="btn small ghost" data-disconnect>Disconnect</button>`;
  } else {
    box.innerHTML = `<button class="btn small primary" data-connect>Connect wallet</button>`;
  }
  document.querySelector(".nav-disc").hidden = !wallet.connected;
  const warn = document.getElementById("netwarn");
  if (wrongNetwork()) {
    warn.hidden = false;
    warn.innerHTML = `<div><span>Adena is on <b>${esc(wallet.chainId)}</b>. PickProof runs on <b>${esc(CONFIG.chainId)}</b>; transactions are blocked until you switch.</span>
      <button class="btn small primary" data-switch>Switch to ${esc(CONFIG.chainId)}</button></div>`;
  } else {
    warn.hidden = true;
  }
}

document.addEventListener("click", async (ev) => {
  const cp = ev.target.closest("[data-copy]");
  if (cp) {
    try {
      await navigator.clipboard.writeText(cp.dataset.copy);
      cp.textContent = "Copied";
      cp.classList.add("done");
      setTimeout(() => {
        cp.textContent = "Copy";
        cp.classList.remove("done");
      }, 1400);
    } catch (_) {
      toast("Your browser blocked clipboard access. Select the value and copy it manually.", "bad");
    }
    return;
  }
  const t = ev.target.closest("[data-connect],[data-disconnect],[data-switch]");
  if (!t) return;
  if (t.hasAttribute("data-connect") && !hasAdena()) {
    toast(`No Adena wallet found in this browser. <a href="https://adena.app" target="_blank" rel="noopener">Install Adena</a>, then reload this page.`, "bad", 12000);
    return;
  }
  try {
    if (t.hasAttribute("data-connect")) await connect();
    if (t.hasAttribute("data-disconnect")) disconnect();
    if (t.hasAttribute("data-switch")) await switchNetwork();
  } catch (e) {
    toast(esc(e.message || e), "bad");
  }
});

const menuBtn = document.getElementById("menu-btn");
const nav = document.getElementById("nav");
function setMenu(open) {
  nav.classList.toggle("open", open);
  menuBtn.setAttribute("aria-expanded", String(open));
  menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
}
menuBtn.addEventListener("click", () => setMenu(!nav.classList.contains("open")));
nav.addEventListener("click", (ev) => ev.target.closest("a") && setMenu(false));
document.addEventListener("keydown", (ev) => ev.key === "Escape" && setMenu(false));

onWalletChange(() => {
  renderWallet();
  route();
});

// ---------- shared round presentation ----------
const STATE_TEXT = {
  RegistrationOpen: "Registration open",
  AwaitingRandomness: "Awaiting randomness",
  Claiming: "Claims open",
  Completed: "Completed",
  Cancelled: "Cancelled",
};
// A round whose registration time has passed but that nobody has closed yet.
const isClosing = (r) => r.state === "RegistrationOpen" && r.regEnd <= now();
function stateBadge(r) {
  const s = typeof r === "string" ? r : r.state;
  if (typeof r === "object" && isClosing(r)) return `<span class="state Closing">Ready to close</span>`;
  return `<span class="state ${esc(s)}">${esc(STATE_TEXT[s] || s)}</span>`;
}

function meter(entries, slots) {
  entries = Number(entries) || 0;
  slots = Number(slots) || 0;
  let fill, over, cap;
  if (entries <= slots) {
    fill = slots ? (entries / slots) * 100 : 0;
    over = 0;
    cap = `${entries} ${entries === 1 ? "entry" : "entries"} · ${slots} ${slots === 1 ? "slot" : "slots"}`;
  } else {
    fill = (slots / entries) * 100;
    over = 100 - fill;
    cap = `${entries} entries for ${slots} ${slots === 1 ? "slot" : "slots"}`;
  }
  return `<div class="meter"><div class="track" role="img" aria-label="${esc(cap)}"><span class="fill" style="width:${fill.toFixed(1)}%"></span><span class="over" style="width:${over.toFixed(1)}%"></span></div><span class="cap">${esc(cap)}</span></div>`;
}

function deadlineCell(r) {
  if (r.state === "RegistrationOpen") return r.regEnd > now() ? ["Closes", until(r.regEnd)] : ["Registration", "ended " + until(r.regEnd)];
  if (r.state === "Claiming" && r.deadline) return ["Claims due", until(r.deadline)];
  if (r.state === "AwaitingRandomness") return ["Status", "drawing"];
  return ["Status", r.state === "Completed" ? "finished" : "cancelled"];
}
function goLabel(r) {
  if (r.state === "RegistrationOpen") return isClosing(r) ? "Close" : "Enter";
  if (r.state === "AwaitingRandomness") return "Draw";
  if (r.state === "Claiming") return "Claims";
  return "Result";
}

function roundRow(r) {
  const [dk, dv] = deadlineCell(r);
  return `<a class="rrow" href="#/round/${esc(r.id)}">
    <div><div class="t">${esc(r.title)}</div>
      <div class="sub"><span class="mono">#${esc(r.id)}</span>${r.category ? `<span>${esc(r.category)}</span>` : ""}${stateBadge(r)}</div></div>
    ${meter(r.entries, r.slots)}
    <div class="c-dep"><span class="k">Deposit</span><span class="v">${esc(gnot(r.deposit))}</span></div>
    <div class="c-dl"><span class="k">${esc(dk)}</span><span class="v">${esc(dv)}</span></div>
    <span class="go">${esc(goLabel(r))} ${ARROW}</span></a>`;
}
const rowHead = `<div class="rlist-head" aria-hidden="true"><span>Round</span><span>Entries against slots</span><span>Deposit</span><span>Timing</span><span></span></div>`;

// ---------- explore ----------
const ICO = {"users": "<svg viewBox=\"0 0 24 24\"><circle cx=\"9\" cy=\"8\" r=\"3.2\"/><path d=\"M3.5 19c.6-3 2.8-4.7 5.5-4.7s4.9 1.7 5.5 4.7\"/><path d=\"M16 5.2a3 3 0 0 1 0 5.6M17.5 14.6c1.6.6 2.7 2 3 4.4\"/></svg>", "lock": "<svg viewBox=\"0 0 24 24\"><rect x=\"5\" y=\"10.5\" width=\"14\" height=\"10\" rx=\"2.5\"/><path d=\"M8 10.5V7.5a4 4 0 0 1 8 0v3\"/></svg>", "check": "<svg viewBox=\"0 0 24 24\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"/></svg>", "spark": "<svg viewBox=\"0 0 24 24\"><path d=\"M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8\"/></svg>", "list": "<svg viewBox=\"0 0 24 24\"><path d=\"M9 6h11M9 12h11M9 18h11\"/><circle cx=\"4.5\" cy=\"6\" r=\"1\"/><circle cx=\"4.5\" cy=\"12\" r=\"1\"/><circle cx=\"4.5\" cy=\"18\" r=\"1\"/></svg>", "gift": "<svg viewBox=\"0 0 24 24\"><rect x=\"3.5\" y=\"9\" width=\"17\" height=\"11.5\" rx=\"2\"/><path d=\"M3.5 13h17M12 9v11.5M12 9C10 5 6.5 5.5 7 7.5S12 9 12 9zM12 9c2-4 5.5-3.5 5 -1.5S12 9 12 9z\"/></svg>"};

// Hero story: one round moving through its lifecycle, looped. It's an illustration,
// labelled as an example, and never shows live data.
const STORY = [
  { title: "Open", state: "Taking entries…", entries: 3, frac: 0.38, result: "Waiting for entries to freeze", drawn: false },
  { title: "Frozen", state: "Entries hashed and locked", entries: 8, frac: 1, result: "Requesting a drand beacon", drawn: false },
  { title: "Drawing", state: "Beacon verified on-chain", entries: 8, frac: 1, result: "Running the shuffle", drawn: false },
  { title: "Drawn", state: "Winners selected", entries: 8, frac: 1, result: "Same inputs, same winners", drawn: true },
];
const timers = [];
const clearTimers = () => timers.splice(0).forEach((t) => clearInterval(t));

function heroStage() {
  const rows = ["g1q8m…4kzt", "g1v2c…9xwe", "g1h7p…ltd3", "g1z0r…k2qa", "g1n4s…8fmu"];
  return `
    <div class="orbit" aria-hidden="true"></div>
    <div class="card c-round">
      <div class="c-top"><span class="c-lbl">${ICO.list} Example round</span><span class="chip">drand</span></div>
      <b class="c-title" id="st-title">Open</b>
      <span class="c-state" id="st-state">Taking entries…</span>
      <div class="c-foot"><span>Builders whitelist · 3 slots</span><span aria-hidden="true">↗</span></div>
    </div>
    <div class="card c-entries">
      <div class="c-top"><span class="ico">${ICO.users}</span><span aria-hidden="true">↗</span></div>
      <span class="c-lbl">Entries</span>
      <div class="big" id="st-entries">3</div>
      <span class="sub">for 3 slots · refundable deposit</span>
      <div class="bar"><i id="st-bar" style="width:38%"></i></div>
    </div>
    <div class="badge"><svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><rect class="logo-f" x="1" y="1" width="30" height="30" rx="8"/><path class="logo-c" d="M9.5 16.5l4.5 4.5 9-10"/></svg><b>PickProof</b><small>Randomness by<br>drand</small></div>
    <span class="packet" aria-hidden="true"></span>
    <div class="card c-result" id="st-result">
      <div class="c-top"><span class="c-lbl">${ICO.check} Ordered result</span></div>
      <ol>${rows.map((r, i) => `<li class="${i < 3 ? "w" : ""}"><span>${String(i + 1).padStart(2, "0")}</span><code>${r}</code><em>${i < 3 ? "selected" : "waitlist"}</em></li>`).join("")}</ol>
      <div class="c-status"><span class="pulse"></span><span id="st-res">Waiting for entries to freeze</span></div>
    </div>
    <div class="bubble" aria-hidden="true">${ICO.check}</div>
    <div class="htag">${ICO.spark}<div><b>Whitelists. Tickets. Grants.</b><small>One open protocol for scarce slots.</small></div><span aria-hidden="true">↗</span></div>
    <button class="pause" type="button" id="st-pause" aria-label="Pause the animation">❚❚</button>`;
}

function runStory() {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let i = 0;
  const show = (s) => {
    const el = (id) => document.getElementById(id);
    if (!el("st-title")) return;
    el("st-title").textContent = s.title;
    el("st-state").textContent = s.state;
    el("st-entries").textContent = s.entries;
    el("st-bar").style.width = `${Math.round(s.frac * 100)}%`;
    el("st-res").textContent = s.result;
    el("st-result").classList.toggle("drawn", s.drawn);
  };
  if (reduce) return show(STORY[3]);
  let paused = false;
  const stage = document.querySelector(".stage");
  document.getElementById("st-pause").addEventListener("click", (ev) => {
    paused = !paused;
    stage.classList.toggle("paused", paused);
    ev.currentTarget.textContent = paused ? "▶" : "❚❚";
    ev.currentTarget.setAttribute("aria-label", paused ? "Play the animation" : "Pause the animation");
  });
  timers.push(setInterval(() => !paused && show(STORY[(i = (i + 1) % STORY.length)]), 2600));
}

// Rolling word: each word slides up out while the next slides in from below.
function runRoll(root) {
  const words = [...root.querySelectorAll(".roll > span")];
  if (words.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let i = 0;
  timers.push(
    setInterval(() => {
      const cur = words[i];
      cur.classList.remove("on");
      cur.classList.add("out");
      i = (i + 1) % words.length;
      const next = words[i];
      next.classList.remove("out");
      void next.offsetWidth;
      next.classList.add("on");
      setTimeout(() => cur.classList.remove("out"), 650);
    }, 2200)
  );
}

// Sections lift in as they scroll into view. Only elements below the fold are hidden,
// and a timer reveals everything after 2.5 s, so nothing can stay invisible.
function liftOnScroll() {
  if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const els = [...main.querySelectorAll("[data-lift]")].filter((el) => el.getBoundingClientRect().top > innerHeight * 0.9);
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("seen"), io.unobserve(e.target))), { threshold: 0.08 });
  els.forEach((el) => (el.classList.add("lift"), io.observe(el)));
  setTimeout(() => els.forEach((el) => el.classList.add("seen")), 2500);
}

// Real drawn rounds, shown as receipts that link to the verifier.
async function loadReceipts(rounds) {
  const box = document.getElementById("receipts");
  if (!box) return;
  const drawn = rounds.filter((r) => r.state === "Claiming" || r.state === "Completed").slice(0, 3);
  if (!drawn.length) {
    box.outerHTML = `<div class="empty"><h3>No round has been drawn yet</h3><p>Receipts appear here as soon as a round is allocated on ${esc(CONFIG.chainName)}.</p></div>`;
    return;
  }
  const full = await Promise.all(drawn.map((r) => realm.round(r.id).catch(() => null)));
  box.innerHTML = full
    .filter(Boolean)
    .map(
      (r) => `<a class="receipt" href="#/verify/${esc(r.id)}">
        <div class="top"><span>#${esc(r.id)}</span><span aria-hidden="true">↗</span></div>
        <h3>${esc(r.title)}</h3>
        <span class="line1">${esc((r.entries || []).length)} entries for ${esc(r.slots)} ${r.slots === 1 ? "slot" : "slots"} · ${r.needsDraw ? `drand round ${esc(r.drandRound)}` : "no draw needed"}</span>
        <span class="ok">${ICO.check.replace("<svg", '<svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4"')} Recorded on-chain · verify it yourself</span>
        <span class="path">${r.seed ? `seed ${esc(r.seed.slice(0, 20))}…` : `entries ${esc((r.entriesHash || "").slice(0, 20))}…`}</span>
      </a>`
    )
    .join("");
}

async function pageExplore() {
  const strip = ["Rules locked at creation", "Frozen entry lists", "drand beacons", "BLS checked on-chain", "Unbiased shuffle", "Ordered waitlist", "Refundable deposits", "Browser verifier", "fairdraw package", "Built on Gno.land"];
  const stripIcons = ["◆", "#", "◎", "✓", "⇄", "≡", "↺", "⌕", "{}", "g"];
  const stripHtml = strip.map((s, i) => `<span><i>${stripIcons[i]}</i>${esc(s)}</span>`).join("");
  main.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow">Fair draws for scarce slots</p>
        <h1>Fairness should be <span class="mark">provable.</span></h1>
        <p class="lede">Transparent allocation for scarce opportunities. Rules are locked, entries are frozen, and winners are selected through verifiable randomness.</p>
        <div class="actions"><a class="btn primary" href="#rounds">Explore rounds <span class="arr">→</span></a><a class="textlink" href="#how">How it works <span aria-hidden="true">↓</span></a></div>
      </div>
      <div class="stage" aria-label="Illustration of an example round moving from open, to frozen, to drawn.">${heroStage()}</div>
    </section>

    <div class="strip" role="marquee" aria-label="What PickProof guarantees"><div class="strip-track">${stripHtml}${stripHtml}</div></div>

    <div class="intro-head" data-lift>
      <p class="eyebrow num">01 / Made for scarce slots</p>
      <h2>Scarce slots. Fair odds.<span class="accent-line">For organisers, entrants & builders.</span></h2>
      <p>Set the rules once. Let anyone enter. Let the maths pick, and let everyone check it.</p>
    </div>
    <div class="duo">
      <article class="feat sage" data-lift>
        <p class="eyebrow num">01 / For organisers</p>
        <h3>Set the rules.<br>Then step away.</h3>
        <p>Slots, deposit and deadlines are fixed at creation. Closing, drawing and promotions run on schedule, for anyone to trigger.</p>
        <div class="scene">
          <div class="mini" style="left:6%;top:6%;transform:rotate(-2deg)"><span class="ico">${ICO.lock}</span><div><b>Rules locked</b><small>3 slots · 1 GNOT · 60 min</small></div></div>
          <div class="connector" style="top:42%"><span class="line"></span><span class="pill">drand</span><span class="line"></span></div>
          <div class="mini" style="right:6%;bottom:4%;transform:rotate(1.5deg)"><span class="ico">${ICO.list}</span><div><b>Winners drawn</b><small>Anyone can run it</small></div></div>
        </div>
        <a class="foot-link" href="#/create">Create a round <span class="arr">→</span></a>
      </article>
      <article class="feat sand" data-lift>
        <p class="eyebrow num">02 / For entrants</p>
        <h3>Enter once.<br>Check everything.</h3>
        <p>One entry per address. A refundable deposit. When the draw runs, your browser can prove it was fair.</p>
        <div class="scene">
          <div class="ticket">
            <span class="c-lbl">Your entry</span>
            <div class="big">#3 <small style="font-size:1rem;color:var(--text-3)">in line</small></div>
            <div class="opts"><span class="on">Entered</span><span>Frozen</span><span>Drawn</span></div>
          </div>
          <div class="toastcard">${ICO.check.replace("<svg", '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4"')} Verified in your browser</div>
        </div>
        <a class="foot-link" href="#/me">See my entries <span class="arr">→</span></a>
      </article>
    </div>
    <div class="uses">
      <a class="use" href="#/create" data-lift><div class="art"><div class="pass"><span class="dot"></span>Whitelist spot · claimed</div></div><h3>Whitelists.</h3><p>Early access for builders, without the "who got picked?" thread.</p><span class="go">Create a whitelist <span class="arr">→</span></span></a>
      <a class="use" href="#/create" data-lift><div class="art"><div class="slots">${[0, 1, 2, 3, 4, 5].map((n) => `<i class="${n < 2 ? "w" : ""}" style="--n:${n}"></i>`).join("")}</div></div><h3>Event tickets.</h3><p>More fans than seats. A fair queue, and a waitlist that moves.</p><span class="go">Run a ticket draw <span class="arr">→</span></span></a>
      <a class="use" href="#/create" data-lift><div class="art"><div class="cal"><small>Shortlist</small><b>12</b></div></div><h3>Grant shortlists.</h3><p>When every application qualifies, pick by rules, not by mood.</p><span class="go">Shortlist fairly <span class="arr">→</span></span></a>
      <a class="use" href="#/create" data-lift><div class="art"><div class="gift">${ICO.gift}</div></div><h3>Giveaways.</h3><p>Community rewards with a result anyone can recompute.</p><span class="go">Start a giveaway <span class="arr">→</span></span></a>
    </div>

    <section class="how" id="how" aria-labelledby="how-h" data-lift>
      <div class="ch-copy">
        <p class="eyebrow num">02 / How it works</p>
        <h2 id="how-h">From entry<span class="accent-line">to proof.</span></h2>
        <p>Every draw deserves clarity, from the first entry to the final order.</p>
      </div>
      <div class="steps3">
        <div class="step"><span class="n">01</span><h3>Lock the rules.</h3><p>The organiser sets slots, deposit and deadlines. They can't be changed afterwards.</p><ul><li>One entry per address</li><li>Exact refundable deposit</li></ul></div>
        <div class="step"><span class="n">02</span><h3>Freeze, then draw.</h3><p>At close, entries are hashed and frozen. A later drand beacon is verified on-chain and seeds one unbiased shuffle.</p><ul><li>BLS signature checked by r/drand</li><li>Block data never used</li></ul></div>
        <div class="step"><span class="n">03</span><h3>Claim or verify.</h3><p>Winners claim within the window; unclaimed slots move down the waitlist. Anyone can rerun the draw.</p><ul><li>Browser and CLI verifiers</li><li>Forfeits go to claimed winners</li></ul></div>
      </div>
    </section>

    <section class="section" id="rounds" aria-labelledby="rounds-h">
      <div class="section-head">
        <div><p class="eyebrow dot">Live on ${esc(CONFIG.chainName)}</p><h2 id="rounds-h">Rounds</h2></div>
        <a class="textlink" href="#/create">Create a round <span class="arr">→</span></a>
      </div>
      <div id="list">${skel(4, "Loading rounds")}</div>
    </section>

    <section class="section" aria-labelledby="rc-h" data-lift>
      <div class="section-head">
        <div><p class="eyebrow dot">Real draws. Open records.</p><h2 id="rc-h">Don't take our word.<span class="accent-line">Verify the draw.</span></h2></div>
        <a class="textlink" href="#/results">See all results <span class="arr">↗</span></a>
      </div>
      <div class="receipts" id="receipts">${skel(1, "Loading receipts")}${skel(1)}${skel(1)}</div>
      <p class="footnote">Read live from ${esc(CONFIG.chainName)}. Each card opens the browser verifier for that round.</p>
    </section>

    <section class="chipsbox" aria-labelledby="g-h" data-lift>
      <p class="eyebrow num">Five guarantees. One open protocol.</p>
      <h2 id="g-h">Nothing here asks for trust.</h2>
      <p>Every promise is held by code or by maths, and you can see which.</p>
      <div class="chips">
        <span>Rules fixed before entry <em>realm</em></span><span>Entries frozen before randomness <em>realm</em></span><span>BLS-verified drand beacon <em>r/drand</em></span><span>Deterministic shuffle <em>fairdraw</em></span><span>Ordered waitlist <em>realm</em></span><span>Refunds if a beacon never arrives <em>realm</em></span><span>Recomputable in any browser <em>you</em></span>
      </div>
      <p class="fine">Block height and timestamps are never used as randomness.</p>
    </section>

    <section class="faq" aria-labelledby="faq-h" data-lift>
      <div class="ch-copy">
        <p class="eyebrow">A little more clarity</p>
        <h2 id="faq-h">A few things<span class="accent-line">worth knowing.</span></h2>
        <p>Fairness is personal.<br>You should know how it works.</p>
      </div>
      <div class="qa">
        <details><summary>What is PickProof?</summary><p>An allocation protocol on Gno.land for whitelists, tickets, grant shortlists and giveaways. It decides who gets a scarce slot in a way anyone can check afterwards.</p></details>
        <details><summary>Do I have to trust the organiser?</summary><p>No. Once a round is created its rules can't change, and every later step (closing, drawing, promoting the waitlist) can be triggered by anyone on schedule.</p></details>
        <details><summary>Where does the randomness come from?</summary><p>From drand, a public randomness beacon run by the League of Entropy. The realm asks for a beacon published after entries freeze, and r/drand checks its signature on-chain before it's used.</p></details>
        <details><summary>What is the deposit for?</summary><p>It's refundable. It makes entering cost something, so people who win but never claim give their slot back. Forfeited deposits go to the winners who did claim.</p></details>
        <details><summary>What if a winner doesn't claim?</summary><p>After the claim window, anyone can promote the waitlist: unclaimed slots pass to the next people in the drawn order.</p></details>
        <details><summary>Can I check a result myself?</summary><p>Yes. Open Verify, enter a round number, and your browser refetches the beacon from drand and reruns the draw position by position. There's a command-line verifier too.</p></details>
      </div>
    </section>

    <section class="closing" aria-labelledby="cta-h" data-lift>
      <div>
        <p class="eyebrow">Your next draw starts here</p>
        <h2 id="cta-h">Make every <span class="roll"><span class="on">whitelist</span><span>ticket</span><span>grant</span><span>giveaway</span></span><br>provable.</h2>
        <p>Set the rules once and let anyone check the outcome.</p>
      </div>
      <a class="btn primary" href="#/create">Create a round <span class="arr">↗</span></a>
    </section>`;
  runStory();
  runRoll(main.querySelector(".closing"));
  liftOnScroll();
  const list = document.getElementById("list");
  try {
    const data = await realm.rounds(0, 50);
    loadReceipts(data.rounds);
    if (!data.rounds.length) {
      list.innerHTML = `<div class="empty"><h3>No rounds yet</h3><p>Nobody has created a round on this realm. The first fair draw could be yours.</p><a class="btn primary" href="#/create">Create a round ${ARROW}</a></div>`;
      return;
    }
    const open = data.rounds.filter((r) => r.state === "RegistrationOpen" && !isClosing(r));
    const live = data.rounds.filter((r) => isClosing(r) || r.state === "AwaitingRandomness" || r.state === "Claiming");
    const done = data.rounds.filter((r) => r.state === "Completed" || r.state === "Cancelled");
    const group = (label, items, note) =>
      items.length ? `<p class="group-label">${esc(label)} <span class="count">${items.length}</span>${note ? `<span class="faint">${esc(note)}</span>` : ""}</p><div class="rtable">${rowHead}${items.map(roundRow).join("")}</div>` : "";
    list.innerHTML =
      (open.length ? "" : `<div class="empty" style="margin-bottom:var(--s5)"><h3>No round is taking entries right now</h3><p>Start one in under a minute, or follow the rounds below through their draw.</p><a class="btn primary" href="#/create">Create a round ${ARROW}</a></div>`) +
      group("Open for entries", open) +
      group("In progress", live, "closing, drawing or claiming") +
      group("Finished", done);
  } catch (e) {
    list.innerHTML = errorBox(e, "rounds");
    const rc = document.getElementById("receipts");
    if (rc) rc.innerHTML = `<p class="muted">Receipts need the same chain connection.</p>`;
  }
}

// ---------- round detail ----------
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

// Lifecycle built only from timestamps and state the realm recorded.
function timeline(r) {
  const t = now();
  const items = [];
  const add = (cls, title, sub) => items.push({ cls, title, sub });
  add("done", "Created, rules locked", when(r.createdAt));
  if (r.state === "RegistrationOpen" && t < r.regEnd) add("now", "Registration open", `closes ${until(r.regEnd)}`);
  else add("done", "Registration closed", when(r.regEnd));

  const closed = r.closedAt > 0;
  if (closed) add("done", "Entries frozen", when(r.closedAt));
  else if (r.state === "RegistrationOpen" && t >= r.regEnd) add("now", "Entries freeze", "waiting for anyone to close");
  else add("todo", "Entries frozen", "when registration closes");

  if (r.state === "Cancelled" && !(r.order || []).length) {
    add("stop", "Cancelled", r.cancelReason || when(r.finishedAt));
    return items;
  }
  if (closed && !r.needsDraw) add("done", "No draw needed", "entries didn't exceed slots");
  else {
    if (closed) add("done", "Randomness requested", `drand round ${r.drandRound}`);
    else add("todo", "Randomness requested", "at close");
    if (r.drawnAt > 0) add("done", "Draw completed", when(r.drawnAt));
    else if (r.state === "AwaitingRandomness") add("now", "Draw", "waiting for the beacon");
    else add("todo", "Draw", "after the beacon arrives");
  }
  if (r.state === "Claiming") add("now", "Claims open", r.deadline ? `due ${until(r.deadline)}` : "");
  else if (r.state === "Completed") add("done", "Claims closed", "");
  else if (r.state !== "Cancelled") add("todo", "Claims open", "after the draw");
  if (r.state === "Completed") add("done", "Round completed", when(r.finishedAt));
  else if (r.state === "Cancelled") add("stop", "Cancelled", r.cancelReason || when(r.finishedAt));
  else add("todo", "Round completed", "");
  return items;
}
const timelineHtml = (r) =>
  `<ol class="tl">${timeline(r)
    .map((x) => `<li class="${x.cls}"><span class="dot" aria-hidden="true"></span><div><b>${esc(x.title)}</b>${x.sub ? `<span>${esc(x.sub)}</span>` : ""}<span class="sr">${{ done: "done", now: "current", todo: "not yet", stop: "stopped" }[x.cls]}</span></div></li>`)
    .join("")}</ol>`;

async function pageRound(id) {
  main.innerHTML = `<p class="loading">Loading round #${esc(id)}…</p>${skel(5, "Loading round")}`;
  let r;
  let mine = null;
  try {
    r = await realm.round(id);
    if (wallet.connected) {
      const list = await realm.entriesOf(wallet.address).catch(() => []);
      mine = list.find((x) => x.id === r.id) || null;
    }
  } catch (e) {
    main.innerHTML = `<a class="back" href="#/">← All rounds</a>${errorBox(e, `round #${id}`)}`;
    return;
  }
  const me = wallet.connected ? wallet.address : "";
  const step = nextStepFor(r, me);
  const entries = r.entries || [];
  const order = r.order || [];
  const offeredCount = r.slotStates ? r.slotStates.filter((s) => s !== "waitlist").length : 0;

  const stubs = order
    .map((a, i) => {
      const s = r.slotStates[i] || "waitlist";
      const label = { offered: "offered", claimed: "won", expired: "expired", waitlist: "waitlist" }[s];
      const divider = i === offeredCount && offeredCount < order.length ? `</ol><p class="stubs-divider">Waitlist, in queue order</p><ol class="stubs reveal">` : "";
      return `${divider}<li class="stub ${s} ${a === me ? "me" : ""}" style="--i:${Math.min(i, 30)}"><span class="pos">${String(i + 1).padStart(2, "0")}</span><span class="who" title="${esc(a)}">${esc(a)}${a === me ? `<span class="you">you</span>` : ""}</span><span class="slot">${label}${r.offerBatch?.[i] > 1 ? " · promoted" : ""}</span></li>`;
    })
    .join("");
  const entriesList = entries
    .map((a, i) => `<li class="stub ${a === me ? "me" : ""}"><span class="pos">${String(i + 1).padStart(2, "0")}</span><span class="who" title="${esc(a)}">${esc(a)}${a === me ? `<span class="you">you</span>` : ""}</span><span class="slot">${r.enteredAt?.[i] ? esc(when(r.enteredAt[i])) : ""}</span></li>`)
    .join("");

  const claimInfo = r.deadline ? until(r.deadline) : `${dur(Math.round(r.claimWindow / 60))} each`;
  const beaconUrl = r.drandRound ? `${CONFIG.drandApi.replace(/\/$/, "")}/${DRAND_CHAIN_HASH}/public/${r.drandRound}` : "";

  main.innerHTML = `
    <a class="back" href="#/">← All rounds</a>
    <header class="rhead">
      <div>
        ${stateBadge(r)}
        <h1>${esc(r.title)}</h1>
        ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ""}
        <div class="meta"><span>Round <span class="mono">#${esc(r.id)}</span></span>${r.category ? `<span>${esc(r.category)}</span>` : ""}<span>Organiser <span class="mono" title="${esc(r.organiser)}">${esc(short(r.organiser))}</span></span></div>
      </div>
    </header>
    <dl class="band">
      <div><dt class="k">Slots</dt><dd class="v">${esc(r.slots)}</dd></div>
      <div><dt class="k">Entries</dt><dd class="v">${esc(entries.length)}</dd></div>
      <div><dt class="k">Entry deposit</dt><dd class="v">${esc(gnot(r.deposit))}</dd></div>
      <div><dt class="k">${r.regEnd > now() ? "Registration closes" : "Registration closed"}</dt><dd class="v sm">${esc(when(r.regEnd))}</dd></div>
      <div><dt class="k">${r.deadline ? "Claim deadline" : "Claim window"}</dt><dd class="v sm">${esc(claimInfo)}</dd></div>
      <div><dt class="k">Minimum entries</dt><dd class="v sm">${r.minEntries ? esc(r.minEntries) : "None"}</dd></div>
    </dl>
    <div class="rgrid">
      <div>
        <section class="nextstep ${step.action ? "go" : ""}" aria-label="What happens next">
          <span class="lbl">What happens next</span>
          <p>${esc(step.text)}</p>
          <div class="actions" id="act"></div>
        </section>
        <div class="demand">${meter(entries.length, r.slots)}</div>
        <section id="results" aria-labelledby="alloc-h">
          ${
            order.length
              ? `<div class="alloc-head"><h2 id="alloc-h">${r.needsDraw ? "Draw result" : "Allocation"}</h2><span class="muted"><small>${r.needsDraw ? `Ordered by drand round <span class="mono">${esc(r.drandRound)}</span>` : "Registration order, no draw needed"}</small></span></div>
                 <p class="muted"><small>${r.needsDraw ? `The first ${esc(r.slots)} were offered slots. Anyone who doesn't claim in time is replaced by the next person in line.` : "Entries didn't exceed slots, so everyone was offered a slot in the order they entered."}</small></p>
                 <ol class="stubs reveal">${stubs}</ol>`
              : `<div class="alloc-head"><h2 id="alloc-h">Entries</h2><span class="muted"><small>${entries.length} so far${r.closedAt ? ", frozen" : ""}</small></span></div>
                 ${entriesList ? `<ol class="stubs">${entriesList}</ol>` : `<div class="empty"><p>No entries yet.</p></div>`}`
          }
        </section>
        <section class="proofsec tech" aria-labelledby="proof-h">
          <div class="tech-head"><h2 id="proof-h">Proof</h2><p class="muted">Everything needed to reproduce this result yourself.</p></div>
          <dl class="proof">
            <div><dt>Randomness source</dt><dd>${esc(r.randomnessSource || "drand evmnet")}</dd></div>
            <div><dt>Beacon round</dt><dd>${r.needsDraw && r.drandRound ? `<span class="val"><span class="mono">${esc(r.drandRound)}</span>${beaconUrl ? `<a class="copy" href="${esc(beaconUrl)}" target="_blank" rel="noopener">drand ↗</a>` : ""}</span>` : `<span class="faint">${r.closedAt ? "not needed" : "requested at close"}</span>`}</dd></div>
            <div><dt>Request id</dt><dd>${copyVal(r.requestId)}</dd></div>
            <div><dt>Entries hash</dt><dd>${r.entriesHash ? copyVal(r.entriesHash) : `<span class="faint">set when entries freeze</span>`}</dd></div>
            <div><dt>Randomness</dt><dd>${copyVal(r.randomness)}</dd></div>
            <div><dt>Seed</dt><dd>${copyVal(r.seed)}</dd></div>
            <div><dt>drand chain</dt><dd>${copyVal(r.drandChainHash || DRAND_CHAIN_HASH)}</dd></div>
          </dl>
          <div class="actions" style="margin-top:var(--s5)">
            <a class="btn primary" href="#/verify/${esc(r.id)}">Verify this round ${ARROW}</a>
            <a class="btn ghost" href="${esc(CONFIG.gnowebUrl)}/${esc(CONFIG.realmPath.replace(/^gno\.land\//, ""))}:${esc(r.id)}" target="_blank" rel="noopener">View on Gnoweb ↗</a>
          </div>
        </section>
      </div>
      <aside>
        <section class="panel side" aria-labelledby="tl-h"><h3 id="tl-h">Round timeline</h3>${timelineHtml(r)}</section>
        ${
          mine
            ? `<section class="panel side" aria-labelledby="mine-h"><h3 id="mine-h">Your entry</h3><dl class="facts">
          <div><dt>Position</dt><dd>${mine.position ? `#${esc(mine.position)}` : "set by the draw"}</dd></div>
          <div><dt>Status</dt><dd>${esc(mine.slot || "entered")}</dd></div>
          <div><dt>Withdrawable</dt><dd>${mine.withdrawn ? "withdrawn" : mine.owed > 0 ? esc(gnot(mine.owed)) : "nothing yet"}</dd></div></dl></section>`
            : ""
        }
        <section class="panel side" aria-labelledby="rules-h"><h3 id="rules-h">Rules</h3>
          <dl class="facts">
            <div><dt>Claim window</dt><dd>${esc(dur(Math.round(r.claimWindow / 60)))} per offer</dd></div>
            <div><dt>Deposit</dt><dd>${esc(gnot(r.deposit))}${r.deposit ? " · refundable" : ""}</dd></div>
            ${r.eligibility ? `<div><dt>Eligibility</dt><dd>${esc(r.eligibility)}</dd></div>` : ""}
          </dl>
          ${r.deposit ? `<p class="muted" style="margin:var(--s4) 0 0"><small>You get the deposit back unless you're offered a slot and don't claim it in time. Forfeited deposits are shared by the winners who claimed.</small></p>` : ""}
          ${r.eligibility ? `<p class="faint" style="margin:var(--s2) 0 0"><small>The eligibility note is shown publicly; the realm doesn't enforce it.</small></p>` : ""}
        </section>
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
          const p = document.createElement("p");
          p.className = "hint";
          p.style.margin = "0";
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
          actBox.append(d);
          actBox.after(p);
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

// ---------- create ----------
const CATEGORIES = ["Whitelist", "Event tickets", "Grant shortlist", "Giveaway", "Early access", "Community reward", "Other"];

function toUgnot(text) {
  const m = String(text).trim().match(/^(\d{1,7})(?:\.(\d{1,6}))?$/);
  if (!m) return NaN;
  return Number(m[1]) * 1e6 + Number((m[2] || "").padEnd(6, "0"));
}

function pageCreate() {
  main.innerHTML = `
    ${head("Create a round", "Set the rules once.", "Then step away.", "Everything is fixed once you submit. After that you have no special power over the round: closing, drawing and promotions are open to anyone, on schedule.")}
    <div class="create">
      <form id="f" novalidate>
        <ol class="steps-ind" id="ind">
          <li class="on"><button type="button" data-goto="0"><span class="n">1</span>Round details</button></li>
          <li><button type="button" data-goto="1"><span class="n">2</span>Allocation rules</button></li>
          <li><button type="button" data-goto="2"><span class="n">3</span>Review and create</button></li>
        </ol>
        <fieldset data-step="0">
          <legend>Round details</legend>
          <p class="legend-sub">What people are entering for. This is shown on the round page.</p>
          <label class="field full"><span>Round name</span><input name="title" maxlength="80" required placeholder="Gno builders whitelist, December"><small class="err" data-err="title"></small></label>
          <label class="field full"><span>Description</span><textarea name="description" maxlength="400" placeholder="What winners get and how you'll deliver it."></textarea><small>Optional. Up to 400 characters.</small></label>
          <label class="field"><span>Category</span><select name="category">${CATEGORIES.map((c) => `<option>${c}</option>`).join("")}</select></label>
          <label class="field"><span>Eligibility note</span><input name="elig" maxlength="200" placeholder="One entry per builder."><small>Shown publicly. The realm doesn't enforce it.</small></label>
        </fieldset>
        <fieldset data-step="1" hidden>
          <legend>Allocation rules</legend>
          <p class="legend-sub">These numbers decide how the draw runs. They can't be changed after creation.</p>
          <label class="field"><span>Slots</span><input name="slots" type="number" min="1" max="500" value="3" required><small>How many people get a slot. 1 to 500.</small><small class="err" data-err="slots"></small></label>
          <label class="field"><span>Entry deposit</span><span class="unit"><input name="deposit" inputmode="decimal" value="1"><em>GNOT</em></span><small>Refundable. Discourages entering and then not claiming. 0 for free.</small><small class="err" data-err="deposit"></small></label>
          <label class="field"><span>Registration lasts</span><span class="unit"><input name="reg" type="number" min="1" max="43200" value="60" required><em>min</em></span><small data-hint="reg"></small><small class="err" data-err="reg"></small></label>
          <label class="field"><span>Claim window per offer</span><span class="unit"><input name="claim" type="number" min="1" max="10080" value="60" required><em>min</em></span><small data-hint="claim"></small><small class="err" data-err="claim"></small></label>
          <label class="field"><span>Minimum entries</span><input name="min" type="number" min="0" max="500" value="0"><small>Below this the round cancels with full refunds. 0 for none.</small><small class="err" data-err="min"></small></label>
        </fieldset>
        <fieldset data-step="2" hidden>
          <legend>Review and create</legend>
          <div class="review" id="review"></div>
        </fieldset>
        <div class="form-nav">
          <button class="btn ghost" type="button" id="prev" hidden>← Back</button>
          <span></span>
          <button class="btn primary" type="submit" id="next">Next: allocation rules ${ARROW}</button>
        </div>
      </form>
      <aside class="preview" aria-label="Live summary" aria-live="polite" id="sum"></aside>
    </div>`;
  const f = document.getElementById("f");
  const sets = [...f.querySelectorAll("fieldset")];
  const inds = [...document.querySelectorAll("#ind li")];
  const prev = document.getElementById("prev");
  const next = document.getElementById("next");
  let step = 0;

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
  const STEP_FIELDS = [["title"], ["slots", "deposit", "reg", "claim", "min"], []];
  const showErrors = (errs, only) => {
    f.querySelectorAll("[data-err]").forEach((el) => {
      const k = el.dataset.err;
      if (only && !only.includes(k)) return;
      el.textContent = errs[k] || "";
      el.closest(".field")?.classList.toggle("invalid", !!errs[k]);
    });
  };

  const agreeText = (v) =>
    v.deposit > 0
      ? `Entrants lock <b>${esc(gnot(v.deposit))}</b> each. It's refunded unless they're offered a slot and miss the ${esc(dur(v.claim))} claim window.`
      : "Entering is free. No deposit is locked.";

  const summary = () => {
    const v = read();
    const slots = Number.isInteger(v.slots) && v.slots > 0 ? Math.min(v.slots, 500) : 0;
    const shown = Math.min(slots, 40);
    f.querySelector('[data-hint="reg"]').textContent = Number.isFinite(v.reg) && v.reg > 0 ? `= ${dur(v.reg)}. Up to 30 days.` : "Up to 30 days (43200 min).";
    f.querySelector('[data-hint="claim"]').textContent = Number.isFinite(v.claim) && v.claim > 0 ? `= ${dur(v.claim)}. Unclaimed offers pass down the waitlist.` : "Up to 7 days (10080 min).";
    document.getElementById("sum").innerHTML = `
      <div class="ph"><span class="lbl">Live summary</span><b>${esc(v.title || "Untitled round")}</b><span class="muted"><small>${esc(v.category)}</small></span></div>
      <div class="pb">
        <span class="k">${slots ? `${slots} ${slots === 1 ? "slot" : "slots"}` : "Slots not set"}</span>
        <div class="tickets" aria-hidden="true">${Array.from({ length: shown }, () => "<i></i>").join("")}${slots > shown ? `<i class="more">+${slots - shown}</i>` : ""}</div>
        <dl class="facts">
          <div><dt>Entry deposit</dt><dd>${esc(Number.isFinite(v.deposit) ? gnot(v.deposit) : "–")}</dd></div>
          <div><dt>Registration</dt><dd>${esc(dur(v.reg))}${Number.isFinite(v.reg) && v.reg > 0 ? `<span class="faint"> · ends ${esc(until(now() + v.reg * 60))}</span>` : ""}</dd></div>
          <div><dt>Claim window</dt><dd>${esc(dur(v.claim))}</dd></div>
          <div><dt>Minimum entries</dt><dd>${Number.isInteger(v.min) && v.min > 0 ? esc(v.min) : "None"}</dd></div>
        </dl>
        <p class="agree" style="margin:var(--s4) 0 0">${agreeText(v)}</p>
      </div>`;
  };

  const review = () => {
    const v = read();
    document.getElementById("review").innerHTML = `
      <dl>
        <div><dt>Round name</dt><dd>${esc(v.title)}</dd></div>
        <div><dt>Description</dt><dd>${v.description ? esc(v.description) : `<span class="faint">None</span>`}</dd></div>
        <div><dt>Category</dt><dd>${esc(v.category)}</dd></div>
        <div><dt>Eligibility note</dt><dd>${v.eligibility ? esc(v.eligibility) : `<span class="faint">None</span>`}</dd></div>
        <div><dt>Slots</dt><dd>${esc(v.slots)}</dd></div>
        <div><dt>Entry deposit</dt><dd>${esc(gnot(v.deposit))}</dd></div>
        <div><dt>Registration</dt><dd>${esc(dur(v.reg))} from creation</dd></div>
        <div><dt>Claim window</dt><dd>${esc(dur(v.claim))} per offer</dd></div>
        <div><dt>Minimum entries</dt><dd>${v.min ? esc(v.min) + ", otherwise cancelled with refunds" : "None"}</dd></div>
      </dl>
      <p class="agree">${agreeText(v)} When registration closes, anyone can freeze the entries; the realm then requests a drand beacon and anyone can run the draw.</p>
      <p class="muted" style="margin:0"><small>Creating the round costs only the network fee. Adena will show the exact transaction before you sign.</small></p>`;
  };

  const go = (n) => {
    step = n;
    sets.forEach((s, i) => (s.hidden = i !== n));
    inds.forEach((li, i) => {
      li.classList.toggle("on", i === n);
      li.classList.toggle("done", i < n);
    });
    prev.hidden = n === 0;
    next.innerHTML = n === 0 ? `Next: allocation rules ${ARROW}` : n === 1 ? `Next: review ${ARROW}` : "Create round";
    if (n === 2) review();
    sets[n].querySelector("input,select,textarea")?.focus({ preventScroll: true });
  };
  // Moving forward requires every earlier step to be valid.
  const tryGo = (target) => {
    const errs = validate(read());
    for (let s = 0; s < target; s++) {
      const bad = STEP_FIELDS[s].filter((k) => errs[k]);
      if (bad.length) {
        showErrors(errs, STEP_FIELDS[s]);
        go(s);
        f.querySelector(`[name="${bad[0]}"]`)?.focus();
        return false;
      }
    }
    go(target);
    return true;
  };
  document.getElementById("ind").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-goto]");
    if (b) tryGo(Number(b.dataset.goto));
  });
  prev.addEventListener("click", () => go(Math.max(0, step - 1)));
  f.addEventListener("input", (ev) => {
    summary();
    const k = ev.target.name === "elig" ? "" : ev.target.name;
    if (k && f.querySelector(`[data-err="${k}"]`)?.textContent) showErrors(validate(read()), [k]);
  });
  summary();
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (step < 2) {
      tryGo(step + 1);
      return;
    }
    const v = read();
    const errs = validate(v);
    showErrors(errs);
    if (Object.keys(errs).length) {
      tryGo(2);
      return;
    }
    if (!wallet.connected) {
      try {
        await connect();
      } catch (e) {
        toast(esc(e.message || e), "bad");
        return;
      }
    }
    const res = await act(next, "Create round", "CreateRound", [v.title, v.description, v.category, v.eligibility, v.slots, v.min, v.deposit, v.reg, v.claim]);
    if (!res) return;
    const newId = returnedString(res.data);
    location.hash = newId ? `#/round/${newId}` : "#/";
  });
}

// ---------- my entries ----------
// Derived only from EntriesOfJSON fields: state, slot, position, owed, withdrawn, deadline.
function entryStatus(x) {
  const t = now();
  const refund = x.owed > 0 && !x.withdrawn;
  switch (x.state) {
    case "RegistrationOpen":
      return { cls: "good", text: "Entered, waiting for close", group: "active" };
    case "AwaitingRandomness":
      return { cls: "wait", text: "Waiting for draw", group: "active" };
    case "Claiming":
      if (x.slot === "offered") return x.deadline && t > x.deadline ? { cls: "muted", text: "Claim window ended", group: "active" } : { cls: "win", text: "Winner, claim available", group: "action" };
      if (x.slot === "claimed") return { cls: "win", text: "Slot claimed", group: "active" };
      if (x.slot === "expired") return { cls: "bad", text: "Offer expired", group: "active" };
      return { cls: "wait", text: x.position ? `Waitlisted, #${x.position}` : "Waitlisted", group: "active" };
    case "Completed":
      if (refund) return { cls: "win", text: `${x.slot === "claimed" ? "Won" : "Refund"}: ${gnot(x.owed)} to withdraw`, group: "action" };
      if (x.withdrawn) return { cls: "muted", text: x.slot === "claimed" ? "Won, payout withdrawn" : "Deposit withdrawn", group: "history" };
      return { cls: "muted", text: x.slot === "claimed" ? "Won" : x.slot === "expired" ? "Offer expired" : "Round completed", group: "history" };
    case "Cancelled":
      if (refund) return { cls: "wait", text: `Refund ready: ${gnot(x.owed)}`, group: "action" };
      return { cls: "bad", text: x.withdrawn ? "Cancelled, refunded" : "Round cancelled", group: "history" };
  }
  return { cls: "muted", text: x.state, group: "history" };
}

async function pageMe() {
  main.innerHTML = `${head("My entries", "Your draws,", "and what comes next.", "Every round this address entered, with the one action that matters right now.")}<div id="me"></div>`;
  const box = document.getElementById("me");
  if (!wallet.connected) {
    box.innerHTML = needWallet("the rounds you've entered");
    return;
  }
  box.innerHTML = skel(4, "Loading your entries");
  try {
    const list = (await realm.entriesOf(wallet.address)).slice().reverse();
    if (!list.length) {
      box.innerHTML = `<div class="empty"><h3>No entries yet</h3><p><span class="mono">${esc(short(wallet.address))}</span> hasn't entered any round. Find one that's open and join the draw.</p><a class="btn primary" href="#/">Browse rounds ${ARROW}</a></div>`;
      return;
    }
    const rows = list.map((x) => ({ x, s: entryStatus(x) }));
    const active = rows.filter((e) => ["RegistrationOpen", "AwaitingRandomness", "Claiming"].includes(e.x.state)).length;
    const won = rows.filter((e) => e.x.slot === "claimed" || e.x.slot === "offered").length;
    const owed = rows.reduce((sum, e) => sum + (e.x.withdrawn ? 0 : Number(e.x.owed) || 0), 0);
    const card = ({ x, s }) => `<a class="entry ${s.group === "action" ? "act" : ""}" href="#/round/${esc(x.id)}">
        <div><div class="t">${esc(x.title)}</div><div class="sub"><span class="mono">#${esc(x.id)}</span> · ${esc(STATE_TEXT[x.state] || x.state)}${x.position ? ` · position ${esc(x.position)}` : ""}</div></div>
        <span class="status ${s.cls}">${esc(s.text)}</span><span class="cta-mini">${s.group === "action" ? "Act now" : "Open"} ${ARROW}</span></a>`;
    const grp = (label, items) => (items.length ? `<p class="group-label">${esc(label)} <span class="count">${items.length}</span></p><div class="elist">${items.map(card).join("")}</div>` : "");
    box.innerHTML = `
      <dl class="stats">
        <div><dt class="k">Rounds entered</dt><dd class="v">${list.length}</dd></div>
        <div><dt class="k">Active</dt><dd class="v">${active}</dd></div>
        <div><dt class="k">Slots won</dt><dd class="v ${won ? "hl" : ""}">${won}</dd></div>
        <div><dt class="k">Ready to withdraw</dt><dd class="v ${owed ? "hl" : ""}">${esc(owed ? gnot(owed) : "0")}</dd></div>
      </dl>
      ${grp("Needs your action", rows.filter((e) => e.s.group === "action"))}
      ${grp("Active", rows.filter((e) => e.s.group === "active"))}
      ${grp("History", rows.filter((e) => e.s.group === "history"))}`;
  } catch (e) {
    box.innerHTML = errorBox(e, "your entries");
  }
}

// ---------- results ----------
async function pageResults() {
  main.innerHTML = `${head("Results", "Who got a slot.", "And who's next in line.", "Rounds that have been drawn or allocated. Verification runs in your browser when you ask for it.")}<div id="list">${skel(3, "Loading results")}</div>`;
  const list = document.getElementById("list");
  try {
    const data = await realm.rounds(0, 50);
    const done = data.rounds.filter((r) => r.state === "Claiming" || r.state === "Completed").slice(0, 12);
    if (!done.length) {
      list.innerHTML = `<div class="empty"><h3>No round has been drawn yet</h3><p>Results appear here once a round's entries are frozen and allocated.</p><a class="btn" href="#/">See open rounds ${ARROW}</a></div>`;
      return;
    }
    const full = await Promise.all(done.map((r) => realm.round(r.id).catch(() => null)));
    list.innerHTML = `<div class="res-list">${full
      .map((r, i) => {
        if (!r) return `<div class="notice bad"><p>Couldn't load round #${esc(done[i].id)}.</p></div>`;
        const order = r.order || [];
        const states = r.slotStates || [];
        const top = order.map((a, k) => ({ a, k, s: states[k] || "waitlist" })).filter((x) => x.s !== "waitlist");
        const wait = order.map((a, k) => ({ a, k, s: states[k] || "waitlist" })).filter((x) => x.s === "waitlist");
        const claimed = top.filter((x) => x.s === "claimed").length;
        return `<article class="res">
          <div class="l">
            <div>${stateBadge(r)}</div>
            <h3>${esc(r.title)}</h3>
            <div class="meta"><span>Round <span class="mono">#${esc(r.id)}</span></span><span>${r.needsDraw ? `drand round <span class="mono">${esc(r.drandRound)}</span>` : "no draw needed"}</span></div>
            <dl class="facts">
              <div><dt>Slots</dt><dd>${esc(r.slots)}</dd></div>
              <div><dt>Entries</dt><dd>${esc((r.entries || []).length)}</dd></div>
              <div><dt>Winners claimed</dt><dd>${claimed} of ${top.length} offered</dd></div>
              <div><dt>Seed</dt><dd>${r.seed ? `<span class="mono" title="${esc(r.seed)}">${esc(r.seed.slice(0, 14))}…</span>` : `<span class="faint">not needed</span>`}</dd></div>
              <div><dt>Verification</dt><dd class="faint">not run in this browser</dd></div>
            </dl>
            <div class="actions"><a class="btn small primary" href="#/verify/${esc(r.id)}">Verify ${ARROW}</a><a class="btn small ghost" href="#/round/${esc(r.id)}">Open round</a></div>
          </div>
          <div class="r">
            <div><span class="k" style="margin-bottom:var(--s2)">Selected</span>
            <ol class="winners">${top.map((x) => `<li class="${x.s}"><span class="pos">${String(x.k + 1).padStart(2, "0")}</span><span class="who" title="${esc(x.a)}">${esc(x.a)}</span><span class="tag">${{ offered: "offered", claimed: "claimed", expired: "expired" }[x.s]}</span></li>`).join("")}</ol></div>
            ${wait.length ? `<div><span class="k" style="margin-bottom:var(--s2)">Waitlist, in queue order</span><ol class="winners wl">${wait.slice(0, 5).map((x) => `<li><span class="pos">${String(x.k + 1).padStart(2, "0")}</span><span class="who" title="${esc(x.a)}">${esc(x.a)}</span><span class="tag">waiting</span></li>`).join("")}</ol></div>` : ""}
            <p class="waitline">${wait.length > 5 ? `and ${wait.length - 5} more on the waitlist.` : wait.length ? "" : "Nobody on the waitlist."}</p>
          </div>
        </article>`;
      })
      .join("")}</div>`;
  } catch (e) {
    list.innerHTML = errorBox(e, "results");
  }
}

// ---------- verify ----------
const CHECK_GROUPS = [
  ["Round data integrity", ["Round data", "Frozen participant list"]],
  ["Entry list integrity", ["Participant list", "Participant commitment"]],
  ["Randomness validation", ["Randomness", "Randomness format", "Randomness timing", "Randomness proof"]],
  ["Deterministic selection", ["Seed derivation", "Winner selection", "Waitlist selection", "Draw"]],
];
const ICON = {
  ok: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  no: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  part: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v8M12 17.5v.5"/></svg>`,
};
const VERDICT_TEXT = {
  [OUTCOME.VERIFIED]: "Every check ran and passed. The on-chain result is exactly what the round's rules and inputs produce.",
  [OUTCOME.FAILED]: "At least one check failed. The recorded result does not match what was recomputed. See the failing checks below.",
  [OUTCOME.INCOMPLETE]: "Not everything could be checked yet, usually because the round hasn't reached its draw. Nothing failed.",
  [OUTCOME.NO_PROOF]: "Every other check passed, but the beacon couldn't be fetched from drand here, so the randomness itself is unconfirmed. The command-line verifier runs the same check.",
};

async function pageVerify(id) {
  main.innerHTML = `
    ${head("Verify", "Don't trust the result.", "Recompute it.", "This reruns a round in your browser. It fetches the drand beacon from the drand network, not from the realm, repeats the same algorithm, and compares every step with what's on-chain.")}
    <form class="vform" id="vf"><label class="field"><span>Round number</span><input name="id" inputmode="numeric" placeholder="e.g. 3" value="${esc(id ? (String(decodeURIComponent(id)).match(/\d+/) || [""])[0] : "")}" required></label><button class="btn primary">Run verification</button></form>
    <div id="out">${
      id
        ? ""
        : `<div class="vexplain">
        <div><b>Entry list integrity</b><p>The participant list is hashed again and compared with the commitment the realm stored when entries froze.</p></div>
        <div><b>Randomness validation</b><p>The beacon is fetched from drand, checked to be published after the freeze, and used to re-derive the on-chain randomness.</p></div>
        <div><b>Deterministic selection</b><p>The seed and the full shuffle are recomputed. Winners and waitlist must match the chain position by position.</p></div>
      </div>`
    }</div>`;
  const out = document.getElementById("out");
  const run = async (raw) => {
    const rid = (String(decodeURIComponent(raw)).match(/\d+/) || [""])[0];
    if (!rid) {
      out.innerHTML = `<p class="muted">Enter a round number, like 3.</p>`;
      return;
    }
    out.innerHTML = `<p class="loading">Recomputing round #${esc(rid)}: reading the round, fetching the drand beacon, rerunning the draw…</p>`;
    let r;
    try {
      r = await realm.round(rid);
    } catch (e) {
      out.innerHTML = errorBox(e, `round #${rid}`);
      return;
    }
    const res = await verifyRound(r);
    const cls = res.outcome === OUTCOME.VERIFIED ? "ok" : res.outcome === OUTCOME.FAILED ? "no" : "part";
    const STATUS = { pass: "Verified", fail: "Failed", skip: "Not checked" };
    const used = new Set();
    const secs = CHECK_GROUPS.map(([title, names]) => {
      const cs = res.checks.filter((x) => names.includes(x.name));
      cs.forEach((x) => used.add(x));
      return [title, cs];
    });
    const rest = res.checks.filter((x) => !used.has(x));
    if (rest.length) secs.push(["Other checks", rest]);
    const secHtml = secs
      .filter(([, cs]) => cs.length)
      .map(([title, cs]) => `<section class="rsec"><h3>${esc(title)}</h3><ul>${cs.map((x) => `<li class="chk ${x.status}"><span class="st">${STATUS[x.status]}</span><div><b>${esc(x.name)}</b>${x.detail ? `<span class="d">${esc(x.detail)}</span>` : ""}</div></li>`).join("")}</ul></section>`)
      .join("");
    const pending = res.outcome === OUTCOME.INCOMPLETE ? CHECK_GROUPS.slice(1).filter(([, names]) => !res.checks.some((x) => names.includes(x.name))).map(([t]) => t) : [];

    const onchain = r.order || [];
    const compare =
      res.recomputed && res.recomputed.length
        ? `<div class="compare"><span class="k" style="margin-bottom:var(--s3)">Recomputed order against the chain</span><table><colgroup><col class="p"><col><col><col class="s"></colgroup>
          <thead><tr><th>#</th><th>Recomputed</th><th>On-chain</th><th></th></tr></thead><tbody>
          ${res.recomputed
            .slice(0, 50)
            .map((a, i) => `<tr><td class="p">${i + 1}</td><td title="${esc(a)}">${esc(a)}</td><td title="${esc(onchain[i] || "")}">${esc(onchain[i] || "–")}</td>${a === onchain[i] ? `<td class="m">match</td>` : `<td class="x">differs</td>`}</tr>`)
            .join("")}</tbody></table></div>`
        : "";
    out.innerHTML = `
      <article class="report ${cls === "no" ? "failed" : ""}" aria-live="polite">
        <div class="verdict ${cls}">
          <span class="ico">${ICON[cls]}</span>
          <div><h2>${esc(res.outcome)}</h2><p>${esc(VERDICT_TEXT[res.outcome] || "")}</p></div>
          <div class="meta-r"><span class="mono">#${esc(r.id)}</span> · ${esc(r.title)}<br><small class="faint">${esc(STATE_TEXT[r.state] || r.state)}</small></div>
        </div>
        <div class="inputs">
          <div><span class="k">Entries hash</span>${r.entriesHash ? copyVal(r.entriesHash, r.entriesHash.slice(0, 18) + "…") : `<span class="faint">not frozen yet</span>`}</div>
          <div><span class="k">Beacon</span>${r.needsDraw && r.drandRound ? `<span class="mono">drand round ${esc(r.drandRound)}</span>` : `<span class="faint">${r.closedAt ? "not needed" : "not requested yet"}</span>`}</div>
          <div><span class="k">Seed</span>${r.seed ? copyVal(r.seed, r.seed.slice(0, 18) + "…") : `<span class="faint">–</span>`}</div>
        </div>
        ${secHtml}
        ${pending.length ? `<section class="rsec"><h3>Pending</h3><ul><li class="chk skip"><span class="st">Not reached</span><div><b>${esc(pending.join(", "))}</b><span class="d">These checks run once the round reaches that stage.</span></div></li></ul></section>` : ""}
        ${compare}
      </article>
      <div class="actions" style="margin-top:var(--s5)"><a class="btn" href="#/round/${esc(r.id)}">Open round ${ARROW}</a>${r.order && r.order.length ? `<button class="btn ghost" type="button" id="rerun">Run again</button>` : ""}</div>`;
    document.getElementById("rerun")?.addEventListener("click", () => run(rid));
  };
  document.getElementById("vf").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const rid = (String(new FormData(ev.target).get("id")).match(/\d+/) || [""])[0];
    if (rid) location.hash = `#/verify/${rid}`;
  });
  if (id) run(id);
}

// ---------- developer ----------
// Live node status, read from the configured RPC. Shows only what the node returned.
async function nodeStatus() {
  const res = await fetch(CONFIG.rpcUrl.replace(/\/$/, "") + "/", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "status", params: {} }),
  });
  if (!res.ok) throw new Error(`the node answered ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || "RPC error");
  const r = body.result || {};
  return { network: r.node_info?.network || "", height: r.sync_info?.latest_block_height || "", time: r.sync_info?.latest_block_time || "" };
}

function pageDev() {
  const gw = (p) => `${CONFIG.gnowebUrl}/${p.replace(/^gno\.land\//, "")}`;
  const ident = (label, path) => `<div><dt>${esc(label)} · <a class="faint" href="${esc(gw(path))}" target="_blank" rel="noopener">Gnoweb ↗</a></dt><dd>${copyVal(path)}</dd></div>`;
  const repo = CONFIG.repoUrl ? CONFIG.repoUrl.replace(/\/$/, "") : "";
  main.innerHTML = `
    ${head("Developer", "A protocol first.", "The app is one use of it.", "A stateless draw package, a realm that enforces the round lifecycle, and drand randomness verified on-chain.")}
    <div class="dev">
      <div class="prose">
        <h2>Use fairdraw from any realm</h2>
        <p>Give it 32 bytes of verified randomness, a round id and a frozen list. It returns one reproducible order: the first <i>slots</i> entries win, the rest form the waitlist.</p>
<pre><span class="kw">import</span> "${esc(CONFIG.fairdrawPath)}"

<span class="c">// 1. Freeze your list. 2. Get verified randomness (r/drand). 3. Draw.</span>
res := fairdraw.Draw(randomness, roundID, entries, slots)
winners  := res.Winners()   <span class="c">// first slots entries</span>
waitlist := res.Waitlist()  <span class="c">// the rest, in queue order</span>
seed     := res.Seed        <span class="c">// publish it so others can check</span></pre>
        <h2>How the order is computed</h2>
        <ol class="spec">
          <li><span><b>Commitment.</b> SHA-256( "fairdraw/v1" ‖ 0x00 ‖ u64(n) ‖ for each entry: u64(len) ‖ bytes ).</span></li>
          <li><span><b>Seed.</b> SHA-256( "fairdraw/v1" ‖ 0x00 ‖ u64(len(id)) ‖ id ‖ commitment ‖ randomness ).</span></li>
          <li><span><b>Stream.</b> Block <i>k</i> = SHA-256( seed ‖ u64(k) ), read as four big-endian u64 values.</span></li>
          <li><span><b>Unbiased index.</b> To pick in [0, m), draw u64 values and reject any below 2<sup>64</sup> mod m; return v mod m.</span></li>
          <li><span><b>Shuffle.</b> Fisher–Yates from the last index down: for i = n−1 … 1, swap i with an index picked in [0, i].</span></li>
        </ol>
        <p><small>u64 is 8 bytes big-endian; ‖ is concatenation. Strings are UTF-8.</small></p>
        <h2>Where the randomness comes from</h2>
        <p>At close, the realm asks r/drand for the first drand evmnet round published at least 30 seconds later. A relayer, or anyone from the round page, submits that beacon; r/drand checks its BLS signature on-chain (BN254 pairing) and derives a per-request value SHA-256(beacon ‖ requester ‖ ":" ‖ request id). Block height and timestamps are never used as randomness.</p>
        <h2>Read the data</h2>
<pre>RoundsJSON(offset, limit)   <span class="c">// list, newest first</span>
RoundJSON("id")             <span class="c">// full record incl. entries, seed, order</span>
EntriesOfJSON("g1…")        <span class="c">// one address across rounds</span></pre>
        <p>Query with <code>vm/qeval</code> on the node, or call them from another realm.</p>
        <h2>Settings for this page</h2>
        <p>To point this app at a local gnodev chain, open it with <code>?rpc=http://127.0.0.1:26657&amp;chain=dev&amp;gnoweb=http://127.0.0.1:8888</code>. Overrides are saved in this browser.</p>
        <button class="btn small" id="reset">Reset to defaults</button>
      </div>
      <aside>
        <section class="panel side tech" aria-labelledby="net-h"><h3 id="net-h">Network</h3>
          <dl class="kv">
            <div><dt>RPC status</dt><dd id="rpc-st"><span class="live">checking…</span></dd></div>
            <div><dt>Chain id</dt><dd class="mono">${esc(CONFIG.chainId)}</dd></div>
            <div><dt>Latest block</dt><dd class="mono" id="rpc-h">–</dd></div>
            <div><dt>RPC</dt><dd>${copyVal(CONFIG.rpcUrl)}</dd></div>
          </dl>
        </section>
        <section class="panel side" aria-labelledby="id-h"><h3 id="id-h">Deployed packages</h3>
          <dl class="kv stack">${ident("Realm", CONFIG.realmPath)}${ident("fairdraw", CONFIG.fairdrawPath)}${ident("drand realm", CONFIG.drandRealmPath)}</dl>
        </section>
        <section class="panel side" aria-labelledby="tools-h"><h3 id="tools-h">Verification tools</h3>
          <ul class="doclinks">
            <li><a href="#/verify">Browser verifier <span>→</span></a></li>
            ${repo ? `<li><a href="${esc(repo)}/tree/main/verify" target="_blank" rel="noopener">Command-line verifier (Go) <span>↗</span></a></li>` : ""}
            <li><a href="${esc(CONFIG.drandApi)}/${DRAND_CHAIN_HASH}/info" target="_blank" rel="noopener">drand evmnet chain info <span>↗</span></a></li>
          </ul>
        </section>
        ${
          repo
            ? `<section class="panel side" aria-labelledby="doc-h"><h3 id="doc-h">Documentation</h3><ul class="doclinks">
          ${[["README.md", "Overview"], ["docs/ARCHITECTURE.md", "Architecture"], ["docs/RANDOMNESS.md", "Randomness"], ["docs/VERIFICATION.md", "Verification"], ["docs/SECURITY.md", "Security"]]
            .map(([p, l]) => `<li><a href="${esc(repo)}/blob/main/${p}" target="_blank" rel="noopener">${l} <span>↗</span></a></li>`)
            .join("")}</ul></section>`
            : ""
        }
      </aside>
    </div>`;
  document.getElementById("reset").addEventListener("click", () => {
    resetConfig();
    location.href = location.pathname + "#/dev";
    location.reload();
  });
  nodeStatus()
    .then((s) => {
      const st = document.getElementById("rpc-st");
      if (!st) return;
      const mismatch = s.network && s.network !== CONFIG.chainId;
      st.innerHTML = `<span class="live ${mismatch ? "down" : "up"}">${mismatch ? `reachable, but on ${esc(s.network)}` : "reachable"}</span>`;
      document.getElementById("rpc-h").textContent = s.height ? `${s.height}${s.time ? ` · ${when(Date.parse(s.time) / 1000)}` : ""}` : "–";
    })
    .catch((e) => {
      const st = document.getElementById("rpc-st");
      if (st) st.innerHTML = `<span class="live down">unreachable</span> <small class="faint">${esc(e.message || e)}</small>`;
    });
}

// ---------- router ----------
function route() {
  const h = location.hash.replace(/^#/, "") || "/";
  if (h === "rounds" || h === "how") return; // in-page anchors on Explore
  const [, page, arg] = h.split("/");
  const navKey = { "": "explore", round: "explore", create: "create", me: "me", results: "results", verify: "verify", dev: "dev" }[page || ""];
  document.querySelectorAll("[data-nav]").forEach((a) => (a.dataset.nav === navKey ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  setMenu(false);
  clearTimers();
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
      main.innerHTML = `<div class="empty"><h3>Page not found</h3><p>That page doesn't exist.</p><a class="btn" href="#/">Go to Explore</a></div>`;
  }
}

window.addEventListener("hashchange", route);

// Light and dark theme: the choice is saved in this browser; the default follows the system.
const themeBtn = document.getElementById("theme-btn");
function syncThemeButton() {
  const dark = document.documentElement.dataset.theme === "dark";
  themeBtn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  themeBtn.title = dark ? "Light mode" : "Dark mode";
}
themeBtn.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("pickproof:theme", next);
  } catch (_) {}
  syncThemeButton();
});
syncThemeButton();

// The header gains a background once the page scrolls under it.
const bar = document.getElementById("bar");
const onScroll = () => bar.classList.toggle("scrolled", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true });
onScroll();
document.getElementById("foot-net").textContent = `${CONFIG.chainName} (${CONFIG.chainId})`;
if (CONFIG.repoUrl) document.getElementById("foot-src").innerHTML = `<a href="${esc(CONFIG.repoUrl)}" target="_blank" rel="noopener">Source on GitHub ↗</a>`;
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
