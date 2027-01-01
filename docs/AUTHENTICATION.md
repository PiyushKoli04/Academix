# Authentication & SSO Guide

Academix delegates identity to the central **Syntax Syndicate** OAuth 2.0 + PKCE (`S256`) hub (`https://syntaxsyndicate.co.in`) and exchanges hub authorization codes for Firebase custom tokens.

---

## 1. Endpoints & Environment Mapping

Defined in [`js/auth-bridge.js`](../js/auth-bridge.js):

| Setting | Local Dev (`localhost` / `127.0.0.1`) | Production |
| :--- | :--- | :--- |
| `HUB_ORIGIN` | `http://localhost:3000` | `https://syntaxsyndicate.co.in` |
| `SITE_ID` (`client_id`) | `academix` | `academix` |
| `CALLBACK_PATH` | `/auth/sso/callback` | `/auth/sso/callback` |
| `REDIRECT_URI` | `${window.location.origin}/auth/sso/callback` | `https://academix.syntaxsyndicate.co.in/auth/sso/callback` |
| `HUB_AUTHORIZE_URL` | `${HUB_ORIGIN}/oauth/authorize` | `${HUB_ORIGIN}/oauth/authorize` |
| `HUB_TOKEN_URL` | `${HUB_ORIGIN}/oauth/token` | `${HUB_ORIGIN}/oauth/token` |
| `HUB_LOGOUT_URL` | `${HUB_ORIGIN}/oauth/logout` | `${HUB_ORIGIN}/oauth/logout` |

---

## 2. End-to-End OAuth + Account Confirmation Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Landing as Academix (/)
    participant Hub as Syntax Syndicate Hub
    participant Callback as /auth/sso/callback
    participant Firebase as Firebase Auth

    User->>Landing: Click "Sign in via Syntax Syndicate"
    Landing->>Landing: Create random state & PKCE verifier/challenge (S256)
    Landing->>Landing: Store PKCE record in sessionStorage
    Landing->>Hub: Redirect to /oauth/authorize?client_id=academix&...
    Hub-->>Callback: Redirect with ?code=...&state=...
    Callback->>Callback: Validate state & pop PKCE record
    Callback->>Hub: POST /oauth/token (authorization_code + code_verifier)
    Hub-->>Callback: { site_custom_token, id_token }
    Note over Callback: Tokens stay ONLY in memory.<br/>Firebase Auth is NOT signed in yet.
    Callback->>User: Render "Confirm your account" card

    alt User clicks "Continue"
        User->>Callback: Click Continue
        Callback->>Firebase: signInWithCustomToken(site_custom_token)
        Callback->>Callback: Store id_token, confirm session & save last-account hint
        Callback->>Landing: window.location.replace(returnTo || "/#/home")
    else User clicks "Select other account"
        User->>Callback: Click Select other account
        Callback->>Callback: Clear local tokens, hints & redirect target
        Callback->>Hub: Redirect /oauth/logout?redirect_uri={origin}/?action=login
        Hub-->>Landing: Redirect back to /?action=login
        Landing->>Hub: beginLogin({ prompt: "select_account" })
    else User clicks "Cancel and return home"
        User->>Callback: Click Cancel
        Callback->>Callback: Discard pending in-memory login
        Callback->>Landing: window.location.replace("/")
    end
```

### Why Two Steps (`exchangeLoginCallback` + `finalizePendingLogin`)?

- `exchangeLoginCallback()` validates the OAuth callback, removes the one-time PKCE record, exchanges the code, decodes `id_token` claims, and returns a pending login object **in memory only**.
- `finalizePendingLogin()` runs only after the user explicitly clicks **Continue**. It stores the hub `id_token`, executes `signInWithCustomToken()`, marks `academix:session-confirmed`, and remembers the account hint.
- Closing the tab or clicking **Cancel and return home** leaves no session or token behind.
- `completeLoginCallback()` remains exported as a wrapper for compatibility.

---

## 3. Session State Machine

```mermaid
stateDiagram-v2
    [*] --> SignedOut: No Firebase user
    SignedOut --> HubRedirect: Click "Sign in via Syntax Syndicate"
    HubRedirect --> ConfirmAccount: Returned to /auth/sso/callback

    ConfirmAccount --> ActiveSession: Click "Continue"
    ConfirmAccount --> SwitchLogout: Click "Select other account"
    ConfirmAccount --> SignedOut: Click "Cancel and return home"

    ActiveSession --> WelcomeBack: Re-open public entry in new tab (session unconfirmed)
    WelcomeBack --> ActiveSession: Click "Continue as <Name>"
    WelcomeBack --> SwitchLogout: Click "Select a new account"

    ActiveSession --> SignedOut: Sign out (keeps last-account hint)
    ActiveSession --> SwitchLogout: Profile → Switch account

    SwitchLogout --> HubRedirect: Hub redirects to /?action=login (prompt=select_account)
```

---

## 4. Browser Storage Keys

| Key | Storage | Purpose |
| :--- | :--- | :--- |
| `academix:oauth:pkce` | `sessionStorage` | Temporary `{ state, code_verifier, redirect_uri, return_to }` (deleted immediately on callback) |
| `academix:hub:id-token` | `sessionStorage` + `localStorage` | Raw `id_token` + decoded claims for instant shell prefill |
| `academix:last-account` | `localStorage` | Non-sensitive display hint (`uid`, `name`, `email`, `photoURL`, `syntaxId`) for the Welcome back card |
| `academix:session-confirmed` | `sessionStorage` | Tracks the `uid` confirmed in the current browser tab |
| `academix:signed-out-notice` | `sessionStorage` | Shows the one-time *"You’ve been signed out of Academix."* toast |
| `academix:switching-account` | `sessionStorage` | Marks an in-progress hub logout → re-login switch |
| `academix:redirect-target` | `sessionStorage` + `localStorage` | Deep-link hash preserved across login (30-minute TTL) |

---

## 5. Cache Safety Configuration

To guarantee the confirmation screen and switch-account logic are never skipped by stale caches:

- **`firebase.json`** sets `Cache-Control: no-store` for:
  - `/auth/sso/callback`
  - `/auth/callback.html`
  - `/auth/callback.js`
  - `/js/auth-bridge.js`
- **`sw.js`** skips interception/caching for `/auth/sso/callback`, `/auth/callback.html`, and `/auth/callback.js`.
- **`auth/callback.html`** and **`auth/callback.js`** include versioned module URLs (`?v=2`).

---

## 6. Troubleshooting

| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| Login jumps straight into the app without showing *Confirm your account* | Older deployment or stale cached JS/SW | Run `firebase deploy --only hosting`, hard-refresh (`Ctrl+Shift+R`), or clear site data so `academix-v40` activates |
| *Switch account* is missing in Profile | Live site is serving a pre-`eaa4e3c` deploy | Deploy latest `main` (`firebase deploy --only hosting`); the button is `#profile-switch-account` under **Profile → Account** |
| `403` from `/oauth/token` | Client ID or origin not allow-listed on the hub | Allow-list `SITE_ID = "academix"` and the current origin in Syntax Syndicate hub config |
| *"Your login session expired or opened in a different tab"* | `academix:oauth:pkce` missing in `sessionStorage` | Complete sign-in in the same tab where it started |
| Local dev gets 404 on `/auth/sso/callback` | Simple static server doesn't apply `firebase.json` rewrites | Run `firebase emulators:start --only hosting` to test the callback rewrite locally |
| *Select other account* reuses the old account | `HUB_LOGOUT_URL` didn't clear hub cookie or redirect back | Verify hub `/oauth/logout` clears the session cookie and honors `redirect_uri`; `SWITCH_ACCOUNT_VIA_LOGOUT = true` is already enabled in `js/auth-bridge.js` |

