# Academix Architecture

This document describes the technical architecture, data model, routing lifecycle, caching strategy, and native Android integration of **Academix**.

---

## 1. High-Level Layers

```mermaid
flowchart TB
    subgraph UI["Presentation Layer (HTML + Modular CSS)"]
        CSS["base.css · components.css · layout.css · pages.css · admin.css"]
        HTML["index.html · auth/callback.html · app-login.html · 404.html"]
    end

    subgraph App["Application Layer (Vanilla ES Modules)"]
        Router["js/app.js (Boot, Auth Guard, Hash Router)"]
        State["js/state.js (Session State, Theme, Selection)"]
        UIKit["js/ui.js (Icons, Sheets, Dialogs, Toasts, SEO Meta)"]
        Pages["js/pages/* (Student Views + Admin Dashboard)"]
    end

    subgraph Services["Service Layer"]
        AuthBridge["js/auth-bridge.js (OAuth 2.0 + PKCE)"]
        Auth["js/auth.js (User Provisioning & Profile)"]
        DB["js/db.js (Firestore CRUD + Cache)"]
        Drive["js/drive.js + js/services/driveUpload.js"]
        Redirect["js/services/redirect.js"]
        SeoTrigger["js/services/seoTrigger.js"]
        Native["js/native.js (AcademixNative Bridge)"]
    end

    subgraph Infra["Infrastructure"]
        SW["sw.js (Service Worker academix-v40)"]
        FB["Firebase Auth + Cloud Firestore + Hosting"]
        Hub["Syntax Syndicate OAuth Hub"]
        GDrive["Google Drive API v3"]
        GHA["GitHub Actions (APK + Programmatic SEO)"]
    end

    HTML --> Router
    CSS --> UI
    Router --> Pages
    Pages --> State
    Pages --> UIKit
    Pages --> Services
    AuthBridge <--> Hub
    Auth <--> FB
    DB <--> FB
    Drive <--> GDrive
    SeoTrigger -.-> GHA
    SW --- Hosting[(Firebase Hosting)]
    Native --- WebView[(Android WebView)]
```

---

## 2. Boot & Routing Lifecycle

Academix uses hash-based routing (`#/home`, `#/library`, `#/subject/{id}`, `#/viewer/{docId}`, `#/admin/*`) paired with static public entry points (`/`, `/notes/`, `/install-app/`, `/auth/sso/callback`).

```mermaid
flowchart TD
    Start(["Page Load (index.html)"]) --> DeepLink["Capture deep-link target (?redirect / #/notes / referrer)"]
    DeepLink --> SwitchCheck{"?action=login present?"}
    SwitchCheck -->|Yes| ForceSelect["beginLogin({ prompt: 'select_account' })"]
    SwitchCheck -->|No| RouteCheck["Parse initial hash route"]
    RouteCheck --> Guard["guardProtectedPage({ redirect: !isPublicEntryRoute })"]
    Guard --> AuthObs["observeAuth(handleAuthState)"]

    AuthObs --> SignedIn{"Firebase user present?"}
    SignedIn -->|No| PublicCheck{"Public entry or signing out?"}
    PublicCheck -->|Yes| Landing["Render signed-out landing (with last-account hint if any)"]
    PublicCheck -->|No| HubLogin["beginLogin() -> Syntax Syndicate Hub"]

    SignedIn -->|Yes| ConfirmCheck{"Public entry & no deep link & session unconfirmed?"}
    ConfirmCheck -->|Yes| Welcome["Render 'Welcome back' confirmation card"]
    ConfirmCheck -->|No| Prefill["Prefill app shell from hub id_token claims"]
    Prefill --> Load["Parallel load: user profile, branches, years, contributors, settings"]
    Load --> Blocked{"profile.blocked == true?"}
    Blocked -->|Yes| Unavail["Render 'Account unavailable' screen"]
    Blocked -->|No| Render["Subscribe settings + render active route + check onboarding"]
```

### Deep-Link Recovery

`js/services/redirect.js` preserves deep-link hashes (such as `#/subject/cs403` or `#/viewer/doc123`) across the OAuth redirect using both `sessionStorage` and `localStorage` with a **30-minute TTL**. Once authentication completes, `consumeRedirectTarget()` restores the user directly to the requested note.

Static SEO pages (`/notes/{slug}/`) link into `#/notes/{slug}`, which `resolveNotesDeepLink()` maps dynamically to the live `#/subject/{id}` route.

---

## 3. Firestore Data Model

```mermaid
erDiagram
    YEARS ||--o{ SUBJECTS : organizes
    BRANCHES }o--o{ SUBJECTS : "branchIds[]"
    SUBJECTS ||--o{ DOCUMENTS : contains
    SUBJECTS ||--o{ CONTRIBUTIONS : targets
    SUBJECTS ||--o{ ACTIVITY : logs
    USERS ||--o{ CONTRIBUTIONS : submits
    CONTRIBUTORS ||--o{ DOCUMENTS : credited_on

    USERS {
        string uid PK
        string name
        string email
        string photoURL
        string syntaxId
        string role "user | admin"
        boolean blocked
        string yearId FK
        string branchId FK
        boolean termsAccepted
        string termsAcceptedAt
        array bookmarks
        array recentlyViewed
        map completedModules
        timestamp createdAt
        timestamp lastLogin
    }

    YEARS {
        string id PK
        string name
        array semesters
        number order
    }

    BRANCHES {
        string id PK
        string name
        string shortName
        number order
    }

    SUBJECTS {
        string id PK
        string name
        string code
        string description
        string yearId FK
        number semester
        array branchIds
        array modules
        number viewCount
        number order
        timestamp updatedAt
    }

    DOCUMENTS {
        string id PK
        string subjectId FK
        string title
        string type "main | pyq | formula | syllabus | lab | assignment | other"
        boolean isMain
        string driveFileId
        string driveUrl
        number pages
        string sizeLabel
        timestamp createdAt
    }

    CONTRIBUTIONS {
        string id PK
        string uid FK
        string subjectId FK
        string title
        string driveFileId
        string contributorName
        string status "pending | approved | rejected"
        string approvedDocId
        string reviewedBy
        string rejectionReason
        timestamp createdAt
        timestamp updatedAt
    }

    CONTRIBUTORS {
        string id PK
        string name
        string role
        string link
        string photoURL
        number uploadsCount
    }

    ADS {
        string id PK
        boolean active
        number impressions
        number clicks
        timestamp createdAt
    }

    ACTIVITY {
        string id PK
        string subjectId FK
        timestamp createdAt
    }

    SETTINGS {
        string id PK "app"
        boolean adsEnabled
        string version
        string aboutText
        string contactEmail
        string seoWebhookUrl
    }
```

### Security Rules Summary (`firestore.rules`)

| Collection | Student (`signedIn`) | Owner | Admin (`role == 'admin'` & not blocked) |
| :--- | :--- | :--- | :--- |
| `users` | Denied (other users) | `get`, `create` (`role: 'user'`, `blocked: false`), limited `update` | Full CRUD + `list` |
| `years`, `branches`, `contributors`, `activity` | `read` | — | Full write |
| `subjects` | `read`, increment `viewCount` by `+1` only | — | Full write |
| `documents` | `read` | — | Full write |
| `contributions` | Denied (other users) | `get`/`list` own; `create` as `pending`; `update`/`delete` while `pending`/`rejected` | Full CRUD |
| `ads` | `read`, increment `impressions` or `clicks` by `+1` only | — | Full write |
| `settings` | `read` | — | Full write |

---

## 4. Service Worker & Caching Strategy

The service worker (`sw.js`, currently `academix-v40`) separates offline shell reliability from authentication freshness:

| Request Pattern | Strategy | Notes |
| :--- | :--- | :--- |
| `/auth/sso/callback`, `/auth/callback.html`, `/auth/callback.js` | **Bypass SW (Network Only)** | Ensures account confirmation UI & callback JS are never served stale |
| Navigation requests (`/`, `/index.html`, etc.) | **Network First** | Falls back to cached `./index.html` when offline |
| Same-origin `.js`, `.css`, `.json` | **Network First (`cache: "no-cache"`)** | Bypasses browser HTTP cache while keeping offline fallback |
| Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) | **Cache First (`FONT_CACHE`)** | Instant typography with offline persistence |

`firebase.json` additionally enforces `Cache-Control: no-store` on `/auth/sso/callback`, `/auth/callback.html`, `/auth/callback.js`, and `/js/auth-bridge.js`, and `Cache-Control: no-cache` on `/sw.js`.

---

## 5. Android WebView Wrapper (`app/`)

The Android wrapper (`in.co.syntaxsyndicate.academix`) hosts the live web app inside a `WebView` with a small JavaScript bridge (`window.AcademixNative`) for operations that should run in the system browser instead of an embedded WebView (like Google Drive OAuth).

```mermaid
sequenceDiagram
    participant Web as Academix WebView
    participant Native as MainActivity (AcademixNative)
    participant Browser as System Browser
    participant Page as /app-login.html

    Web->>Native: openBrowserLogin("drive" | "login")
    Native->>Native: Generate & persist random 16-byte nonce
    Native->>Browser: ACTION_VIEW https://academix.syntaxsyndicate.co.in/app-login.html?mode=...&nonce=...
    Browser->>Page: Complete OAuth flow
    Page->>Native: Redirect academix://auth?nonce=...&driveToken=...
    Native->>Native: Verify & consume nonce (replay protection)
    Native->>Web: evaluateJavascript("window.__academixBrowserAuth(payload)")
```

### Host Allowlist Inside WebView

- Stays inside WebView: `academix.syntaxsyndicate.co.in` (and subdomains), `google.com`, `googleusercontent.com`, `gstatic.com`, `firebaseapp.com`, `googleapis.com`.
- Opens externally: all other origins and non-`http(s)` schemes.
- File inputs (`<input type="file">`) are wired through `WebChromeClient.onShowFileChooser()` to the native Android picker.

