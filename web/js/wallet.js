// Adena wallet integration (window.adena), following docs.adena.app:
// AddEstablish, GetAccount, SwitchNetwork, AddNetwork, On, DoContract with a
// /vm.m_call message. No simulated connections or transactions.
import { CONFIG } from "./config.js";

const listeners = new Set();
export const wallet = { address: "", chainId: "", connected: false };

function emit() {
  for (const fn of listeners) fn(wallet);
}
export function onWalletChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function hasAdena() {
  return typeof window !== "undefined" && !!window.adena;
}

export function wrongNetwork() {
  return wallet.connected && wallet.chainId && wallet.chainId !== CONFIG.chainId;
}

export class WalletError extends Error {}

async function refreshAccount() {
  const res = await window.adena.GetAccount();
  if (res?.status !== "success" || !res.data?.address) {
    wallet.connected = false;
    wallet.address = "";
    emit();
    throw new WalletError(res?.message || "Adena did not return an account. Unlock Adena and try again.");
  }
  wallet.address = res.data.address;
  wallet.chainId = res.data.chainId || res.data.chain_id || "";
  wallet.connected = true;
  emit();
}

let subscribed = false;
function subscribe() {
  if (subscribed || typeof window.adena.On !== "function") return;
  subscribed = true;
  try {
    window.adena.On("changedNetwork", (chainId) => {
      wallet.chainId = chainId;
      emit();
    });
    window.adena.On("changedAccount", () => refreshAccount().catch(() => {}));
  } catch (_) {
    /* older Adena without events: state refreshes on next action */
  }
}

export async function connect() {
  if (!hasAdena()) throw new WalletError("Adena is not installed. Install it from adena.app, then reload this page.");
  const res = await window.adena.AddEstablish("PickProof");
  if (res?.status !== "success" && res?.code !== 4001) {
    throw new WalletError(res?.message || "The connection was not approved.");
  }
  subscribe();
  await refreshAccount();
}

// Restores a connection the user already approved, without a popup.
export async function restore() {
  if (!hasAdena()) return;
  try {
    await refreshAccount();
    subscribe();
  } catch (_) {
    /* not connected yet */
  }
}

export function disconnect() {
  // Adena has no dapp-side disconnect; this forgets the session in this tab.
  wallet.connected = false;
  wallet.address = "";
  wallet.chainId = "";
  emit();
}

export async function switchNetwork() {
  let res = await window.adena.SwitchNetwork(CONFIG.chainId);
  if (res?.status !== "success") {
    const added = await window.adena.AddNetwork({
      chainId: CONFIG.chainId,
      chainName: CONFIG.chainName,
      rpcUrl: CONFIG.rpcUrl,
    });
    if (added?.status !== "success") throw new WalletError(added?.message || "Could not add the network to Adena.");
    res = await window.adena.SwitchNetwork(CONFIG.chainId);
    if (res?.status !== "success") throw new WalletError(res?.message || "Could not switch network.");
  }
  wallet.chainId = CONFIG.chainId;
  emit();
}

// call signs and broadcasts one realm call. Returns { hash, height, data }.
// Throws WalletError with the chain's or wallet's message on failure.
export async function call(func, args = [], sendUgnot = 0) {
  if (!wallet.connected) throw new WalletError("Connect your wallet first.");
  if (wrongNetwork()) throw new WalletError(`Adena is on ${wallet.chainId}. Switch to ${CONFIG.chainId}.`);
  const res = await window.adena.DoContract({
    messages: [
      {
        type: "/vm.m_call",
        value: {
          caller: wallet.address,
          send: sendUgnot > 0 ? `${sendUgnot}ugnot` : "",
          pkg_path: CONFIG.realmPath,
          func,
          args: args.map(String),
          max_deposit: "10000000ugnot",
          max_deposit: "10000000ugnot",
        },
      },
    ],
    memo: "",
  });
  if (res?.status !== "success") {
    throw new WalletError(txMessage(res));
  }
  return { hash: res.data?.hash || "", height: res.data?.height || "", data: res.data };
}

function txMessage(res) {
  const raw = [res?.message, res?.data?.deliverTx?.ResponseBase?.Log, res?.data?.checkTx?.ResponseBase?.Log]
    .filter(Boolean)
    .join(" ");
  if (/reject|cancel/i.test(res?.type || "") || /reject|cancel/i.test(raw)) return "You rejected the transaction in Adena.";
  const m = raw.match(/panic:?\s*([^\n]+)/i) || raw.match(/msg:\s*"?([^"\n]+)/);
  return (m ? m[1] : raw || "The transaction failed.").slice(0, 300);
}

// The string a realm call returned, if the wallet response carries it.
export function returnedString(txData) {
  try {
    const b64 = txData?.deliverTx?.ResponseBase?.Data;
    if (!b64) return "";
    const m = atob(b64).match(/\("([^"]*)" string\)/);
    return m ? m[1] : "";
  } catch (_) {
    return "";
  }
}
