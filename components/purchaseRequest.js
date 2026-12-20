"use client";

const pendingKeys = new Map();

// Retain the same key after network errors/202 so a retry cannot spend twice.
// A changed request body is a new purchase; a completed response retires its key.
export async function purchaseRequest(url, options) {
  const storageKey = `purchase:${url}:${options.body}`;
  let key = pendingKeys.get(storageKey);
  try { key = sessionStorage.getItem(storageKey); } catch { /* unavailable storage */ }
  key ||= crypto.randomUUID();
  pendingKeys.set(storageKey, key);
  try { sessionStorage.setItem(storageKey, key); } catch { /* key still valid for this request */ }
  const response = await fetch(url, { ...options, headers: { ...options.headers, "Idempotency-Key": key } });
  if (response.status !== 202 && response.status < 500) {
    pendingKeys.delete(storageKey);
    try { sessionStorage.removeItem(storageKey); } catch { /* unavailable storage */ }
  }
  if (response.status === 202) return new Response(await response.text(), { status: 409, headers: response.headers });
  return response;
}
