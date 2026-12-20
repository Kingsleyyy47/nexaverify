import { readLimitedJson } from "./bounded-body.mjs";
// Return only JSON objects. Invalid JSON, null, arrays and primitive values
// must be a client error before a route destructures or changes any data.
const BOOLEAN_FIELDS = new Set([
  "enabled", "disabled", "favorite", "auto", "autoMarkup", "customerVisible",
  "daisysmsEnabled", "daisysmsLongTermEnabled", "daisysimEnabled", "usOnlyEnabled",
  "pocketfiVirtualAccountEnabled", "istarEnabled", "socialBoostEnabled", "virtualAccountEnabled",
]);

export async function readObjectBody(request) {
  try {
    const body = request.body && typeof request.body.getReader === "function" ? await readLimitedJson(request, 32768) : await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    // A string such as "false" is truthy in JS and must never enable a
    // provider or product. Every API switch uses actual JSON booleans.
    if (Object.entries(body).some(([key, value]) => BOOLEAN_FIELDS.has(key) && typeof value !== "boolean")) return null;
    const valid = (v, depth = 0) => {
      if (depth > 5) return false;
      if (typeof v === "string") return v.length <= 4096;
      if (typeof v === "number") return Number.isFinite(v);
      if (Array.isArray(v)) return v.length <= 1000 && v.every(x => valid(x, depth + 1));
      if (v && typeof v === "object") return Object.keys(v).length <= 100 && Object.values(v).every(x => valid(x, depth + 1));
      return v === null || typeof v === "boolean";
    };
    if (!valid(body)) return null;
    return body;
  } catch {
    return null;
  }
}
