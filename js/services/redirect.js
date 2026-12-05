const REDIRECT_KEY = "academix:redirect-target";
const REDIRECT_TTL_MS = 30 * 60 * 1000;

export function isDeepLinkHash(hash) {
  if (!hash || typeof hash !== "string" || !hash.startsWith("#/")) return false;
  const normalized = hash.split("?")[0].replace(/\/+$/, "") || "#/";
  return !["#", "#/", "#/home", "#/login", "#/auth", "#/install-app"].includes(normalized);
}

export function saveRedirectTarget(hash) {
  if (!isDeepLinkHash(hash)) return;
  try {
    sessionStorage.setItem(REDIRECT_KEY, hash);
  } catch { }
  try {
    localStorage.setItem(REDIRECT_KEY, JSON.stringify({ hash, savedAt: Date.now() }));
  } catch { }
}

export function peekRedirectTarget() {
  try {
    const sessionValue = sessionStorage.getItem(REDIRECT_KEY) || "";
    if (isDeepLinkHash(sessionValue)) return sessionValue;
  } catch { }
  try {
    const raw = localStorage.getItem(REDIRECT_KEY);
    const stored = raw ? JSON.parse(raw) : null;
    if (stored?.hash && isDeepLinkHash(stored.hash)) {
      const fresh = !stored.savedAt || Date.now() - Number(stored.savedAt) <= REDIRECT_TTL_MS;
      if (fresh) return stored.hash;
    }
  } catch { }
  return "";
}

export function clearRedirectTarget() {
  try {
    sessionStorage.removeItem(REDIRECT_KEY);
  } catch { }
  try {
    localStorage.removeItem(REDIRECT_KEY);
  } catch { }
}

export function consumeRedirectTarget() {
  const target = peekRedirectTarget();
  clearRedirectTarget();
  return target;
}

