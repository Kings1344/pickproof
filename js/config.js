// Network and realm settings. Edit these after deploying, or override per
// browser with ?rpc=...&chain=...&realm=...&drand=... (saved in localStorage).
const DEFAULTS = {
  chainId: "onyx-1",
  chainName: "Gno.land Onyx testnet",
  rpcUrl: "https://rpc.onyx.testnets.gno.land:443",
  gnowebUrl: "https://onyx.testnets.gno.land",
  // Replace "kingsley" with your namespace (scripts/set-namespace.sh does the realm side).
  realmPath: "gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/pickproof/v0",
  fairdrawPath: "gno.land/p/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/fairdraw/v0",
  drandRealmPath: "gno.land/r/g1v4v3y2zv9dj4vn7m3ye89gpksll63263fwm28z/drand/v0",
  drandApi: "https://api.drand.sh",
  // Optional: a transaction explorer URL with {hash} in it. Left empty until confirmed.
  txExplorer: "",
  repoUrl: "https://github.com/Kings1344/pickproof",
};

const KEYS = { rpc: "rpcUrl", chain: "chainId", realm: "realmPath", drand: "drandRealmPath", gnoweb: "gnowebUrl" };

function load() {
  const cfg = { ...DEFAULTS };
  try {
    Object.assign(cfg, JSON.parse(localStorage.getItem("pickproof.config") || "{}"));
  } catch (_) {
    /* storage unavailable: defaults only */
  }
  const q = new URLSearchParams(typeof location !== "undefined" ? location.search : "");
  let changed = false;
  for (const [param, key] of Object.entries(KEYS)) {
    if (q.has(param)) {
      cfg[key] = q.get(param);
      changed = true;
    }
  }
  if (changed) {
    try {
      localStorage.setItem("pickproof.config", JSON.stringify(cfg));
    } catch (_) {
      /* ignore */
    }
  }
  return cfg;
}

export const CONFIG = load();

export function resetConfig() {
  try {
    localStorage.removeItem("pickproof.config");
  } catch (_) {
    /* ignore */
  }
}
