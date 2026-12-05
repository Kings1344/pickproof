// Read-only access to the realm over the node's RPC (abci_query).
// Uses vm/qeval_json when the node has it, falling back to vm/qeval.
import { CONFIG } from "./config.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

function toHex(s) {
  return Array.from(enc.encode(s), (b) => b.toString(16).padStart(2, "0")).join("");
}

function b64ToText(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return dec.decode(bytes);
}

export class QueryError extends Error {}

export async function abciQuery(path, data, fetchImpl = fetch) {
  // JSON-RPC POST, the same request gnokey sends. text/plain avoids a CORS preflight.
  const url = CONFIG.rpcUrl.replace(/\/$/, "") + "/";
  const bytes = enc.encode(data);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "abci_query", params: { path, data: btoa(bin) } });
  let res;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "text/plain" }, body: payload });
  } catch (e) {
    throw new QueryError(`Can't reach the node at ${CONFIG.rpcUrl}. Check your connection or the RPC URL.`);
  }
  if (!res.ok) throw new QueryError(`The node answered ${res.status}.`);
  const body = await res.json();
  if (body.error) throw new QueryError(body.error.message || body.error.data || "RPC error");
  const base = body.result?.response?.ResponseBase;
  if (!base) throw new QueryError("Unexpected RPC response.");
  if (base.Error) {
    console.error("abci_query failed", path, data, base.Log);
    throw new QueryError(cleanLog(base.Log) || "Query failed.");
  }
  return base.Data ? b64ToText(base.Data) : "";
}

function cleanLog(log) {
  if (!log) return "";
  const lines = log.split("\n").map((l) => l.trim()).filter((l) => l && !/^--=/.test(l));
  const joined = lines.join(" ");
  const m = joined.match(/msg:\s*"?([^"]+)/) || joined.match(/Data:\s*(.+)/);
  return (m ? m[1] : joined).slice(0, 300);
}

// Parses gnokey-style qeval output: ("text" string)  ->  text
export function parseQevalString(out) {
  const s = out.trim();
  const m = s.match(/^\(([\s\S]*) string\)$/);
  if (!m) throw new QueryError("Unexpected qeval output.");
  return JSON.parse(m[1].replace(/\\x([0-9a-fA-F]{2})/g, "\\u00$1"));
}

// Parses qeval_json output: [{"T":...,"V":{"@type":"/gno.StringValue","value":"..."}}, ...]
export function parseQevalJSON(out) {
  const arr = JSON.parse(out);
  return arr.map((tv) => {
    const v = tv.V;
    if (v && typeof v === "object" && "value" in v) return v.value;
    if (tv.N !== undefined) return tv.N; // primitive numbers/bools are packed in N (base64)
    return v;
  });
}

let jsonSupported = false;

// evalString runs a read-only expression on a realm that returns one string.
export async function evalString(pkgPath, expr, fetchImpl = fetch) {
  const data = `${pkgPath}.${expr}`;
  if (jsonSupported) {
    try {
      const vals = parseQevalJSON(await abciQuery("vm/qeval_json", data, fetchImpl));
      if (typeof vals[0] === "string") return vals[0];
    } catch (e) {
      jsonSupported = false; // any qeval_json failure: use plain qeval
    }
  }
  return parseQevalString(await abciQuery("vm/qeval", data, fetchImpl));
}

// Raw qeval text, for non-string results (e.g. drand.Status returns two values).
export async function evalRaw(pkgPath, expr, fetchImpl = fetch) {
  return abciQuery("vm/qeval", `${pkgPath}.${expr}`, fetchImpl);
}

const goStr = (s) => JSON.stringify(String(s));

export const realm = {
  rounds: async (offset = 0, limit = 50) => JSON.parse(await evalString(CONFIG.realmPath, `RoundsJSON(${offset}, ${limit})`)),
  round: async (id) => JSON.parse(await evalString(CONFIG.realmPath, `RoundJSON(${goStr(id)})`)),
  entriesOf: async (addr) => JSON.parse(await evalString(CONFIG.realmPath, `EntriesOfJSON(${goStr(addr)})`)),
};

// Whether r/drand has delivered the randomness for a request. Returns
// true/false, or null if the node could not tell us.
export async function drandReady(requestId) {
  try {
    const out = await evalRaw(CONFIG.drandRealmPath, `Status(${goStr(requestId)})`);
    if (/\btrue bool\b/.test(out)) return true;
    if (/\bfalse bool\b/.test(out)) return false;
  } catch (_) {
    /* fall through */
  }
  return null;
}
