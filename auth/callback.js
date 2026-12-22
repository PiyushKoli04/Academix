import { beginLogin, completeLoginCallback } from "../js/auth-bridge.js";

const spinnerEl = document.getElementById("cb-spinner");
const titleEl = document.getElementById("cb-title");
const statusEl = document.getElementById("cb-status");
const errorEl = document.getElementById("cb-error");
const actionsEl = document.getElementById("cb-actions");
const retryBtn = document.getElementById("cb-retry");

function showCallbackError(message) {
  if (spinnerEl) spinnerEl.hidden = true;
  if (titleEl) titleEl.textContent = "Sign-in could not be completed";
  if (statusEl) statusEl.textContent = "You can retry signing in through the Syntax Syndicate hub.";
  if (errorEl) {
    errorEl.textContent = message || "An unexpected error occurred during OAuth callback.";
    errorEl.hidden = false;
  }
  if (actionsEl) actionsEl.hidden = false;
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

async function runCallback() {
  try {
    const result = await completeLoginCallback(window.location.search);
    if (titleEl) {
      const displayName = result.claims?.name || result.user?.displayName || "";
      titleEl.textContent = displayName ? `Welcome, ${displayName}` : "Signed in!";
    }
    if (statusEl) {
      statusEl.textContent = "Redirecting you back to your notes…";
    }
    window.location.replace(result.returnTo || "/#/home");
  } catch (error) {
    console.error("OAuth callback error:", error);
    showCallbackError(error?.message || "Sign-in failed.");
  }
}

runCallback();

