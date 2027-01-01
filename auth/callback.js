import {
  beginLogin,
  exchangeLoginCallback,
  finalizePendingLogin,
  switchAccount,
} from "../js/auth-bridge.js?v=2";

const cardEl = document.getElementById("cb-card");
const statusViewEl = document.getElementById("cb-status-view");
const confirmViewEl = document.getElementById("cb-confirm-view");
const spinnerEl = document.getElementById("cb-spinner");
const titleEl = document.getElementById("cb-title");
const statusEl = document.getElementById("cb-status");
const errorEl = document.getElementById("cb-error");
const actionsEl = document.getElementById("cb-actions");
const retryBtn = document.getElementById("cb-retry");

const avatarInitialsEl = document.getElementById("cb-avatar-initials");
const avatarImgEl = document.getElementById("cb-avatar-img");
const accountNameEl = document.getElementById("cb-account-name");
const accountVerifiedEl = document.getElementById("cb-account-verified");
const accountEmailEl = document.getElementById("cb-account-email");
const confirmErrorEl = document.getElementById("cb-confirm-error");
const continueBtn = document.getElementById("cb-continue");
const switchBtn = document.getElementById("cb-switch");
const cancelBtn = document.getElementById("cb-cancel");

const continueDefaultHtml = continueBtn ? continueBtn.innerHTML : "";
const switchDefaultHtml = switchBtn ? switchBtn.innerHTML : "";

let pendingLogin = null;

function isSafeHttpUrl(raw) {
  try {
    const parsed = new URL(String(raw || "").trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function getInitials(name, email) {
  const source = String(name || "").trim() || String(email || "").trim();
  if (!source) return "S";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function showCallbackError(message) {
  if (confirmViewEl) confirmViewEl.hidden = true;
  if (statusViewEl) statusViewEl.hidden = false;
  if (cardEl) cardEl.classList.remove("is-confirm");
  if (spinnerEl) spinnerEl.hidden = true;
  if (titleEl) titleEl.textContent = "Sign-in could not be completed";
  if (statusEl) statusEl.textContent = "You can retry signing in through the Syntax Syndicate hub.";
  if (errorEl) {
    errorEl.textContent = message || "An unexpected error occurred during OAuth callback.";
    errorEl.hidden = false;
  }
  if (actionsEl) actionsEl.hidden = false;
  document.title = "Sign-in error — Academix";
}

function showConfirmError(message) {
  if (!confirmErrorEl) {
    showCallbackError(message);
    return;
  }
  confirmErrorEl.textContent = message || "Could not complete sign-in. Please try again.";
  confirmErrorEl.hidden = false;
}

function clearConfirmError() {
  if (!confirmErrorEl) return;
  confirmErrorEl.hidden = true;
  confirmErrorEl.textContent = "";
}

function setConfirmBusy(busy, activeButton = null, label = "") {
  if (continueBtn) continueBtn.disabled = busy;
  if (switchBtn) switchBtn.disabled = busy;
  if (cancelBtn) cancelBtn.disabled = busy;

  if (!busy) {
    if (continueBtn) continueBtn.innerHTML = continueDefaultHtml;
    if (switchBtn) switchBtn.innerHTML = switchDefaultHtml;
    return;
  }

  if (activeButton) {
    activeButton.textContent = "";
    const spin = document.createElement("span");
    spin.className = "cb-btn-spinner";
    spin.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = label;
    activeButton.append(spin, text);
  }
}

function showAccountConfirmation(pending) {
  pendingLogin = pending;
  const claims = pending?.claims || {};
  const email = String(claims.email || "").trim();
  const syntaxId = String(claims.syntaxId || "").trim();
  const name = String(claims.name || claims.displayName || "").trim()
    || (email ? email.split("@")[0] : "")
    || "Syntax Account";
  const photoURL = String(claims.picture || claims.photoURL || "").trim();
  const secondary = email || syntaxId;

  if (accountNameEl) accountNameEl.textContent = name;
  if (accountVerifiedEl) {
    accountVerifiedEl.hidden = claims.email_verified === false;
  }
  if (accountEmailEl) {
    if (secondary) {
      accountEmailEl.textContent = secondary;
      accountEmailEl.hidden = false;
    } else {
      accountEmailEl.hidden = true;
    }
  }
  if (avatarInitialsEl) {
    avatarInitialsEl.textContent = getInitials(name, email);
  }
  if (avatarImgEl) {
    if (photoURL && isSafeHttpUrl(photoURL)) {
      avatarImgEl.onload = () => {
        avatarImgEl.hidden = false;
      };
      avatarImgEl.onerror = () => {
        avatarImgEl.hidden = true;
      };
      avatarImgEl.src = photoURL;
    } else {
      avatarImgEl.hidden = true;
      avatarImgEl.removeAttribute("src");
    }
  }

  clearConfirmError();
  setConfirmBusy(false);
  if (statusViewEl) statusViewEl.hidden = true;
  if (confirmViewEl) confirmViewEl.hidden = false;
  if (cardEl) cardEl.classList.add("is-confirm");
  document.title = "Confirm your account — Academix";
  continueBtn?.focus();
}

retryBtn?.addEventListener("click", async () => {
  retryBtn.disabled = true;
  retryBtn.textContent = "Redirecting to hub…";
  try {
    await beginLogin({ returnTo: "/#/home" });
  } catch (error) {
    retryBtn.disabled = false;
    retryBtn.textContent = "Try signing in again";
    showCallbackError(error?.message || "Could not start hub sign-in.");
  }
});

continueBtn?.addEventListener("click", async () => {
  if (!pendingLogin) {
    showCallbackError("Your sign-in session expired. Please sign in again.");
    return;
  }
  clearConfirmError();
  setConfirmBusy(true, continueBtn, "Signing you in…");
  try {
    const result = await finalizePendingLogin(pendingLogin);
    pendingLogin = null;
    window.location.replace(result.returnTo || "/#/home");
  } catch (error) {
    console.error("Failed to finalize sign-in:", error);
    setConfirmBusy(false);
    showConfirmError(error?.message || "Could not complete sign-in.");
  }
});

switchBtn?.addEventListener("click", async () => {
  clearConfirmError();
  setConfirmBusy(true, switchBtn, "Opening sign-in…");
  const returnTo = pendingLogin?.returnTo || "/#/home";
  try {
    await switchAccount({ returnTo });
    pendingLogin = null;
  } catch (error) {
    console.error("Failed to switch account:", error);
    setConfirmBusy(false);
    showConfirmError(error?.message || "Could not return to the sign-in page.");
  }
});

cancelBtn?.addEventListener("click", () => {
  pendingLogin = null;
  window.location.replace("/");
});

async function runCallback() {
  try {
    const pending = await exchangeLoginCallback(window.location.search);
    showAccountConfirmation(pending);
  } catch (error) {
    console.error("OAuth callback error:", error);
    showCallbackError(error?.message || "Sign-in failed.");
  }
}

runCallback();

