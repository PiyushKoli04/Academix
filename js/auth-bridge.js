import { auth } from "./firebase.js";
import {
  onAuthStateChanged,
  signInWithCustomToken,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  clearRedirectTarget,
  isDeepLinkHash,
  peekRedirectTarget,
  saveRedirectTarget,
} from "./services/redirect.js";

// ============================================================================
// Central Auth Hub Configuration (Public PKCE Client)
// ============================================================================
const IS_LOCAL_DEV = window.location.hostname === "127.0.0.1"
  || window.location.hostname === "localhost";

export const HUB_ORIGIN = IS_LOCAL_DEV
  ? "http://localhost:3000"
  : "https://syntaxsyndicate.co.in";
export const SITE_ID = "academix";
export const CALLBACK_PATH = "/auth/sso/callback";
export const REDIRECT_URI = IS_LOCAL_DEV
  ? `${window.location.origin}${CALLBACK_PATH}`
  : `https://academix.syntaxsyndicate.co.in${CALLBACK_PATH}`;

// Hub OAuth endpoints
export const HUB_AUTHORIZE_URL = `${HUB_ORIGIN}/oauth/authorize`;
export const HUB_TOKEN_URL = `${HUB_ORIGIN}/oauth/token`;
export const HUB_LOGOUT_URL = `${HUB_ORIGIN}/oauth/logout`;

// Set to true for "sign out everywhere" (also terminates the hub session).
// When false, only Academix's Firebase Auth session is cleared.
export const SIGN_OUT_EVERYWHERE = false;
export const HUB_LOGOUT_RETURN_PARAM = "redirect_uri";

const STATE_PATTERN = /^[A-Za-z0-9._~-]{6,128}$/;
const PKCE_STORAGE_KEY = "academix:oauth:pkce";
const ID_TOKEN_KEY = "academix:hub:id-token";
const SIGNED_OUT_NOTICE_KEY = "academix:signed-out-notice";

function isAuthCallbackPath(pathname) {
  const normalized = String(pathname || "").replace(/\/+$/, "");
  return normalized === CALLBACK_PATH
    || normalized === "/auth/callback.html"
    || normalized === "/app-login.html";
}

let loginRedirectInFlight = false;
let signOutInProgress = false;

function base64UrlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecodeToString(segment) {
  const padded = String(segment || "").replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  const base64 = mod ? padded + "=".repeat(4 - mod) : padded;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function decodeJwtClaims(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length < 2) return {};
    const parsed = JSON.parse(base64UrlDecodeToString(parts[1]));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function sanitizeSafeReturnUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "/#/home";
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin) return "/#/home";
    if (isAuthCallbackPath(url.pathname)) {
      return "/#/home";
    }
    return `${url.pathname}${url.search}${url.hash}` || "/#/home";
  } catch {
    return "/#/home";
  }
}

function normalizeQueryRedirectParam(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (value.startsWith("#/")) return `/${value}`;
  if (value.startsWith("/#/")) return value;
  if (value.startsWith("/notes/")) return `/#${value}`;
  if (value.startsWith("/")) return value;
  return "";
}

function resolveReturnTarget(explicitReturnTo = "") {
  if (explicitReturnTo) {
    return sanitizeSafeReturnUrl(explicitReturnTo);
  }

  try {
    const queryRedirect = normalizeQueryRedirectParam(new URLSearchParams(window.location.search).get("redirect"));
    if (queryRedirect) {
      return sanitizeSafeReturnUrl(queryRedirect);
    }
  } catch { }

  if (!isAuthCallbackPath(window.location.pathname)) {
    if (isDeepLinkHash(window.location.hash)) {
      return sanitizeSafeReturnUrl(`/${window.location.hash}`);
    }
    if (!window.location.hash && document.referrer) {
      try {
        const ref = new URL(document.referrer);
        if (ref.origin === window.location.origin && ref.pathname.startsWith("/notes/") && ref.pathname !== "/notes/") {
          return `/#${ref.pathname}`;
        }
      } catch { }
    }
  }

  const savedHash = peekRedirectTarget();
  if (isDeepLinkHash(savedHash)) {
    return sanitizeSafeReturnUrl(`/${savedHash}`);
  }

  if (window.location.pathname !== "/" && window.location.pathname !== "/index.html"
    && !isAuthCallbackPath(window.location.pathname)) {
    return sanitizeSafeReturnUrl(`${window.location.pathname}${window.location.search}${window.location.hash}`);
  }

  return "/#/home";
}

function randomStateToken(byteLength = 24) {
  if (!window.crypto?.getRandomValues) {
    throw new Error("Web Crypto API is unavailable in this browser.");
  }
  const bytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/**
 * Generates an RFC 7636 PKCE pair using SHA-256 (S256).
 * @returns {Promise<{code_verifier: string, code_challenge: string, code_challenge_method: "S256"}>}
 */
export async function generatePkcePair() {
  if (!window.crypto?.getRandomValues || !window.crypto?.subtle?.digest) {
    throw new Error("Web Crypto Subtle API is required for PKCE login (use HTTPS or localhost).");
  }
  const randomBytes = new Uint8Array(48);
  window.crypto.getRandomValues(randomBytes);
  const codeVerifier = base64UrlEncode(randomBytes);
  const data = new TextEncoder().encode(codeVerifier);
  const digest = await window.crypto.subtle.digest("SHA-256", data);
  const codeChallenge = base64UrlEncode(new Uint8Array(digest));
  return {
    code_verifier: codeVerifier,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  };
}

export function storeHubIdToken(idToken) {
  if (!idToken) return null;
  const claims = decodeJwtClaims(idToken);
  const record = JSON.stringify({
    raw: idToken,
    claims,
    storedAt: Date.now(),
  });
  try {
    sessionStorage.setItem(ID_TOKEN_KEY, record);
  } catch { }
  try {
    localStorage.setItem(ID_TOKEN_KEY, record);
  } catch { }
  return claims;
}

export function clearHubIdToken() {
  try {
    sessionStorage.removeItem(ID_TOKEN_KEY);
  } catch { }
  try {
    localStorage.removeItem(ID_TOKEN_KEY);
  } catch { }
}

export function getStoredHubSession() {
  for (const storage of [sessionStorage, localStorage]) {
    try {
      const raw = storage.getItem(ID_TOKEN_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.claims && typeof parsed.claims === "object") {
        return parsed;
      }
    } catch { }
  }
  return null;
}

/**
 * Returns decoded claims (`name`, `email`, `syntaxId`, `picture`, etc.) from
 * the hub-issued `id_token` for instant UI pre-fill before Firestore loads.
 */
export function getHubUserClaims() {
  const session = getStoredHubSession();
  return session?.claims || null;
}

export function getHubIdToken() {
  return getStoredHubSession()?.raw || "";
}

export function isSignOutInProgress() {
  return signOutInProgress;
}

/**
 * Starts the central hub OAuth + PKCE login flow and redirects away immediately.
 */
export async function beginLogin(options = {}) {
  if (loginRedirectInFlight) return;
  loginRedirectInFlight = true;

  try {
    const returnTo = resolveReturnTarget(options.returnTo);
    const hashMatch = returnTo.match(/(#\/.*)$/);
    if (hashMatch && isDeepLinkHash(hashMatch[1])) {
      saveRedirectTarget(hashMatch[1]);
    }

    const state = randomStateToken(24);
    if (!STATE_PATTERN.test(state)) {
      throw new Error("Generated OAuth state did not meet format requirements.");
    }
    const { code_verifier, code_challenge, code_challenge_method } = await generatePkcePair();

    sessionStorage.setItem(
      PKCE_STORAGE_KEY,
      JSON.stringify({
        state,
        code_verifier,
        redirect_uri: REDIRECT_URI,
        return_to: returnTo,
        created_at: Date.now(),
      })
    );

    const authorizeUrl = new URL(HUB_AUTHORIZE_URL);
    authorizeUrl.searchParams.set("client_id", SITE_ID);
    authorizeUrl.searchParams.set("redirect_uri", REDIRECT_URI);
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("code_challenge", code_challenge);
    authorizeUrl.searchParams.set("code_challenge_method", code_challenge_method);

    window.location.replace(authorizeUrl.toString());
  } catch (error) {
    loginRedirectInFlight = false;
    throw error;
  }
}

/**
 * Completes the OAuth/PKCE callback: verifies `state`, exchanges `code` at the
 * hub token endpoint, signs into Firebase via custom token, and caches `id_token`.
 */
export async function completeLoginCallback(search = window.location.search) {
  if (!auth) {
    throw new Error("Firebase is not configured. Check firebase.config.js.");
  }

  const params = new URLSearchParams(search);
  const oauthError = params.get("error");
  const oauthErrorDesc = params.get("error_description");
  const code = params.get("code");
  const returnedState = params.get("state");

  let pkceRaw = "";
  try {
    pkceRaw = sessionStorage.getItem(PKCE_STORAGE_KEY) || "";
    sessionStorage.removeItem(PKCE_STORAGE_KEY);
  } catch { }

  if (oauthError) {
    throw new Error(oauthErrorDesc || `Hub sign-in failed (${oauthError}).`);
  }

  if (!code || !returnedState) {
    throw new Error("Missing authorization code or state in the callback URL.");
  }

  let pkceData = null;
  try {
    pkceData = pkceRaw ? JSON.parse(pkceRaw) : null;
  } catch {
    pkceData = null;
  }

  if (!pkceData?.state || !pkceData?.code_verifier || !pkceData?.redirect_uri) {
    throw new Error("Your login session expired or opened in a different tab. Please try signing in again.");
  }

  if (pkceData.state !== returnedState) {
    throw new Error("Security check failed: OAuth state mismatch.");
  }

  const response = await fetch(HUB_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      code_verifier: pkceData.code_verifier,
      redirect_uri: pkceData.redirect_uri,
      client_id: SITE_ID,
    }),
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errorCode = payload?.error ? String(payload.error) : "";
    const errorDesc = payload?.error_description || payload?.message || "";
    console.error("Hub token exchange failed:", { status: response.status, error: errorCode, error_description: errorDesc, payload });
    if (errorCode || errorDesc) {
      const detail = errorCode && errorDesc && errorDesc !== errorCode
        ? `${errorCode} — ${errorDesc}`
        : (errorCode || errorDesc);
      throw new Error(`Hub token exchange failed (${response.status}): ${detail}`);
    }
    if (response.status === 403) {
      throw new Error(
        `Hub rejected the token exchange (403). Make sure "${SITE_ID}" and origin "${window.location.origin}" are allow-listed in the hub.`
      );
    }
    throw new Error(`Hub token exchange failed (${response.status}).`);
  }

  const siteCustomToken = payload?.site_custom_token || payload?.custom_token || payload?.customToken || "";
  const idToken = payload?.id_token || payload?.idToken || "";

  if (!siteCustomToken) {
    throw new Error("Hub response did not include site_custom_token.");
  }

  const claims = idToken ? storeHubIdToken(idToken) : null;
  const credential = await signInWithCustomToken(auth, siteCustomToken);
  const returnTo = sanitizeSafeReturnUrl(pkceData.return_to || resolveReturnTarget());

  return {
    user: credential.user,
    idToken,
    claims,
    returnTo,
  };
}

export function consumeSignedOutNotice() {
  try {
    const flag = sessionStorage.getItem(SIGNED_OUT_NOTICE_KEY) === "1";
    sessionStorage.removeItem(SIGNED_OUT_NOTICE_KEY);
    return flag;
  } catch {
    return false;
  }
}

/**
 * Page guard: waits for Firebase Auth persistence hydration.
 * On protected routes (redirect !== false), redirects immediately via beginLogin()
 * if `auth.currentUser` is null. Pass `{ redirect: false }` on public entry routes
 * like `/` so the signed-out landing screen can render without auto-redirecting.
 */
export async function guardProtectedPage(options = {}) {
  if (!auth) return null;
  const shouldRedirect = options.redirect !== false;

  if (typeof auth.authStateReady === "function") {
    await auth.authStateReady();
  } else {
    await new Promise((resolve) => {
      const unsubscribe = onAuthStateChanged(auth, () => {
        unsubscribe();
        resolve();
      });
    });
  }

  if (!auth.currentUser && shouldRedirect && !signOutInProgress) {
    await beginLogin();
    return null;
  }

  return auth.currentUser;
}

/**
 * Signs out of Firebase Auth locally, clears cached hub claims, and either
 * redirects to the central hub logout endpoint (when SIGN_OUT_EVERYWHERE is true)
 * or lands cleanly on the public signed-out homepage (`/`).
 */
export async function signOutFromBridge(options = {}) {
  const everywhere = typeof options.signOutEverywhere === "boolean"
    ? options.signOutEverywhere
    : SIGN_OUT_EVERYWHERE;

  signOutInProgress = true;
  clearHubIdToken();
  clearRedirectTarget();

  try {
    sessionStorage.removeItem(PKCE_STORAGE_KEY);
    sessionStorage.setItem(SIGNED_OUT_NOTICE_KEY, "1");
  } catch { }

  if (everywhere) {
    if (auth) {
      await signOut(auth);
    }
    const returnUrl = options.returnTo || `${window.location.origin}/`;
    const logoutUrl = new URL(HUB_LOGOUT_URL);
    logoutUrl.searchParams.set(HUB_LOGOUT_RETURN_PARAM, returnUrl);
    window.location.replace(logoutUrl.toString());
    return;
  }

  const landingPath = window.location.pathname && !isAuthCallbackPath(window.location.pathname)
    ? window.location.pathname
    : "/";
  if (window.location.hash || window.location.search) {
    window.history.replaceState(null, "", landingPath);
  }

  if (auth) {
    await signOut(auth);
  }

  signOutInProgress = false;
}

