export function hasRecentAdminAssurance(claims, userId, now = Math.floor(Date.now() / 1000)) {
  return Boolean(claims?.sub === userId && claims.aal === "aal2" && claims.exp > now &&
    claims.amr?.some(a => a.method === "totp" && Number(a.timestamp) <= now && now - Number(a.timestamp) < 900));
}
