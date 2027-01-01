<div align="center">

<img src="./icons/icon-192.png" alt="Academix Logo" width="96" height="96" />

# Academix

**Your Notes. One Place.**

A calm, view-only engineering notes library, PWA, and Android app — sorted by year, semester, and branch, with central **Syntax Syndicate** SSO, Google Drive PDF reading/contributions, and automated programmatic SEO.

[![Live Site](https://img.shields.io/badge/Live-academix.syntaxsyndicate.co.in-FF4F18?style=flat-square&logo=googlechrome&logoColor=white)](https://academix.syntaxsyndicate.co.in)
[![Firebase Hosting](https://img.shields.io/badge/Hosted%20on-Firebase-FFCA28?style=flat-square&logo=firebase&logoColor=black)](https://firebase.google.com/)
[![PWA Ready](https://img.shields.io/badge/PWA-Offline%20Ready-141517?style=flat-square&logo=pwa&logoColor=white)](./manifest.json)
[![Android APK](https://img.shields.io/badge/Android-API%2024%2B-3DDC84?style=flat-square&logo=android&logoColor=white)](./.github/workflows/build-apk.yml)
[![Zero Build Step](https://img.shields.io/badge/Frontend-Vanilla%20ES%20Modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black)](./js/app.js)
[![SEO Pipeline](https://img.shields.io/badge/SEO-31%20Indexed%20URLs-0EA5E9?style=flat-square&logo=googlesearchconsole&logoColor=white)](./SEO_IMPLEMENTATION.md)

[Live App](https://academix.syntaxsyndicate.co.in) · [Published Notes Catalog](https://academix.syntaxsyndicate.co.in/notes/) · [Architecture](./docs/ARCHITECTURE.md) · [Auth Flow](./docs/AUTHENTICATION.md) · [Setup & Deploy](./docs/SETUP_AND_DEPLOYMENT.md) · [SEO Guide](./SEO_IMPLEMENTATION.md)

</div>

---

## Highlights

| Category | What Academix Includes |
| :--- | :--- |
| **Student Library** | Year → Semester → Branch organization, verified Main Notes PDF first, plus PYQs, Formula Sheets, Syllabi, Lab Manuals, and Assignments. |
| **Distraction-Free Viewer** | View-only Google Drive PDF reader with bookmarking, recently viewed tracking, and module-by-module completion progress. |
| **Central SSO + Confirmation** | OAuth 2.0 + PKCE (`S256`) login via [Syntax Syndicate](https://syntaxsyndicate.co.in) with an interactive **Confirm your account** step, returning-user **Welcome back** screen, and **Switch account** in Profile. |
| **Student Contributions** | Students upload PDFs via Google Drive (`drive.file` scope) and track `pending` / `approved` / `rejected` review status directly inside the app. |
| **Admin Dashboard** | Manage academic structure (years, branches, subjects), documents, student contribution approvals, contributor credits, users, ads, and SEO sync. |
| **Installable Everywhere** | Responsive Light & Coal Black Dark theme, installable Progressive Web App (`academix-v40` service worker), and native Android WebView wrapper with external-browser auth handoff. |
| **Programmatic SEO** | Automated Node.js generator builds static HTML pages for published subjects (`20`) and branches (`8`), plus `/notes/`, `sitemap.xml` (`31` URLs), and `robots.txt` via GitHub Actions. |

---

## System Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["Web / Installable PWA (Vanilla ES Modules + SW)"]
        Android["Android App (WebView + AcademixNative Bridge)"]
    end

    subgraph AuthHub["Central Identity Hub"]
        Hub["Syntax Syndicate OAuth 2.0 + PKCE Hub"]
    end

    subgraph Firebase["Firebase Backend (academix-a4755)"]
        FAuth["Firebase Auth (Custom Token Sign-In)"]
        Firestore[("Cloud Firestore (Catalog, Users, Contributions, Ads)")]
        Hosting["Firebase Hosting (Rewrites + no-store Auth Headers)"]
    end

    subgraph Google["Google Services"]
        Drive["Google Drive API (Preview & drive.file Upload)"]
    end

    subgraph SEO["Programmatic SEO Pipeline"]
        Actions["GitHub Actions (seo-build.yml)"]
        Gen["seo/generate.js + seo/validate.js"]
        Static["/notes/, sitemap.xml, robots.txt"]
    end

    Web --> Hosting
    Android --> Hosting
    Web <-->|OAuth 2.0 + PKCE S256| Hub
    Android -->|Opens System Browser| Hub
    Hub -->|Site Custom Token + ID Token| FAuth
    Web <--> Firestore
    Web <--> Drive
    Android <--> Drive
    Firestore -->|Daily Cron / Admin Dispatch| Actions
    Actions --> Gen --> Static
```

---

## Authentication Flow

Academix does not store passwords. Every login goes through the central **Syntax Syndicate** OAuth 2.0 + PKCE hub and pauses at a **Confirm your account** screen before signing into Firebase Auth.

```mermaid
sequenceDiagram
    actor User
    participant App as Academix (/)
    participant Hub as Syntax Syndicate Hub
    participant CB as /auth/sso/callback
    participant FB as Firebase Auth

    User->>App: Click "Sign in via Syntax Syndicate"
    App->>App: Generate state + PKCE pair (S256)
    App->>Hub: Redirect to /oauth/authorize
    Hub-->>CB: Redirect with code + state
    CB->>Hub: POST /oauth/token (code + code_verifier)
    Hub-->>CB: site_custom_token + id_token
    CB->>User: Show "Confirm your account" card (avatar, name, email)

    alt Click "Continue"
        User->>CB: Confirm account
        CB->>FB: signInWithCustomToken()
        CB->>App: Persist session confirmation & redirect to /#/home
    else Click "Select other account"
        User->>CB: Switch account
        CB->>Hub: Redirect to /oauth/logout -> /?action=login
        App->>Hub: /oauth/authorize?prompt=select_account
    else Click "Cancel and return home"
        User->>CB: Cancel
        CB->>App: Discard in-memory token & return to /
    end
```

See [docs/AUTHENTICATION.md](./docs/AUTHENTICATION.md) for storage keys, returning-user welcome flow, caching headers, and troubleshooting.

---

## Contribution & Publishing Workflow

```mermaid
flowchart LR
    S["Student (/#/contribute)"] -->|Uploads PDF via Google Drive| D["Google Drive (drive.file)"]
    D -->|Saves metadata (status: pending)| C[("Firestore: contributions")]
    C --> A["Admin Review (/#/admin/contributions)"]
    A -->|Approve| P[("Firestore: documents + contributors")]
    A -->|Reject with reason| R["Student sees status & can resubmit"]
    P -->|Triggers seo-update| SEO["GitHub Actions SEO Rebuild"]
```

---

## Routes & Access Matrix

| Route | Access | Purpose |
| :--- | :--- | :--- |
| `/` | Public | Signed-out landing page or returning-user **Welcome back** confirmation |
| `/auth/sso/callback` | Public | Rewritten to `/auth/callback.html`; PKCE exchange & **Confirm your account** step |
| `/notes/` | Public (SEO) | Static catalog index & branch pages (`/notes/branch/{slug}/`) |
| `/notes/{subject-slug}/` | Public (SEO) | Prerendered static subject pages with JSON-LD & deep link into SPA |
| `/install-app/` | Public | App installation guide (PWA + Android APK info) |
| `/#/home` | Student | Dashboard with search, continue studying, and branch overview |
| `/#/library` | Student | Browse subjects filtered by year, semester, and branch |
| `/#/subject/{id}` | Student | Subject syllabus, module completion tracker, and document list |
| `/#/viewer/{docId}` | Student | Distraction-free, view-only PDF reader |
| `/#/bookmarks` | Student | Saved subjects and documents |
| `/#/contribute` | Student | Upload PDF notes via Google Drive and track submission status |
| `/#/profile` | Student | Study setup, dark theme, **Switch account**, legal sheets, and sign-out |
| `/#/about` | Student | Platform overview, contributors leaderboard, and contact details |
| `/#/admin/*` | Admin | Dashboard, Structure, Documents, Contributions, Contributors, Ads, Users |

---

## Project Structure

```text
acegrade/
├── index.html                    # SPA entry shell with permanent-page SEO & JSON-LD
├── manifest.json                 # PWA manifest (start_url: ./#/home)
├── sw.js                         # Service worker (academix-v40, offline shell)
├── firebase.json                 # Hosting rewrites & no-store headers for auth files
├── firebase.config.js            # Firebase web config & Google Drive uploader config
├── firestore.rules               # Role-based Firestore security rules
├── firestore.indexes.json        # Composite Firestore query indexes
├── 404.html                      # Fallback page with crawlable internal navigation
├── app-login.html                # Native Android browser handoff for Drive OAuth / login
├── auth/
│   ├── callback.html             # Standalone "Confirm your account" callback UI
│   └── callback.js               # Deferred PKCE exchange & account confirmation logic
├── css/
│   ├── base.css                  # Design tokens, typography, light/dark themes
│   ├── components.css            # Buttons, inputs, sheets, dialogs, skeletons, toasts
│   ├── layout.css                # App shell, sidebar, bottom navigation
│   ├── pages.css                 # Student views & auth landing screen styles
│   └── admin.css                 # Admin dashboard & management table styles
├── js/
│   ├── app.js                    # Boot lifecycle, auth guard, hash router, onboarding
│   ├── auth-bridge.js            # Syntax Syndicate OAuth 2.0 + PKCE client
│   ├── auth.js                   # Firebase user doc provisioning & profile helpers
│   ├── db.js                     # Firestore queries, caching, writes & SEO triggers
│   ├── drive.js                  # Google Drive URL parsing & viewer embed helpers
│   ├── firebase.js               # Firebase SDK initialization (CDN 10.12.5)
│   ├── legal.js                  # Terms & Conditions / Privacy Policy sheets
│   ├── native.js                 # Android WebView native bridge wrapper
│   ├── state.js                  # Reactive app state, theme & study selection
│   ├── ui.js                     # Icons, sheets, dialogs, toasts, dynamic SEO meta
│   ├── services/
│   │   ├── driveUpload.js        # Google Drive resumable upload service (drive.file)
│   │   ├── redirect.js           # Deep-link redirect preservation across OAuth
│   │   └── seoTrigger.js         # Debounced SEO rebuild dispatcher
│   └── pages/
│       ├── home.js, library.js, subject.js, viewer.js
│       ├── bookmarks.js, contribute.js, profile.js, about.js
│       └── admin/                # dashboard, structure, documents, contributions,
│                                 # contributors, ads, users, shared
├── app/                          # Native Android WebView project (Gradle)
│   ├── build.gradle              # compileSdk 34, minSdk 24, Java 17, signing config
│   └── src/main/java/.../MainActivity.java
├── seo/                          # Programmatic static SEO generator & validator
│   ├── generate.js               # Builds /notes/, sitemap.xml, robots.txt
│   ├── validate.js               # Automated SEO & schema compliance checks
│   ├── export-migration.js       # Migration export helper
│   └── package.json              # firebase-admin dependency
├── notes/                        # Generated static HTML (20 subjects, 8 branches)
├── install-app/                  # Standalone app install page
├── docs/                         # Detailed repository documentation
│   ├── ARCHITECTURE.md           # Deep-dive architecture, ER diagram & SW strategy
│   ├── AUTHENTICATION.md         # PKCE flow, confirmation step & troubleshooting
│   └── SETUP_AND_DEPLOYMENT.md   # Local dev, Firebase, Drive, APK & SEO setup
├── .github/workflows/
│   ├── build-apk.yml             # Automated Android debug APK artifact build
│   └── seo-build.yml             # Automated daily / event-driven SEO sync
├── robots.txt                    # Crawler directives
├── sitemap.xml                   # 31 canonical URLs
└── SEO_IMPLEMENTATION.md         # Full SEO architecture reference
```

---

## Quick Start

> The web app uses **native ES modules** and Firebase CDN imports — no bundler or `npm install` is required to run the frontend.

```bash
# 1. Clone the repository
git clone https://github.com/PiyushKoli04/Academix.git
cd Academix

# 2. Serve locally on localhost (required for Web Crypto PKCE + ES modules)
npx serve . -l 5500
# or: python -m http.server 5500
```

> **Note on OAuth in local dev:** When running on `localhost` or `127.0.0.1`, [`js/auth-bridge.js`](./js/auth-bridge.js) automatically switches `HUB_ORIGIN` to `http://localhost:3000` and `REDIRECT_URI` to `http://localhost:<port>/auth/sso/callback`. Use Firebase Hosting emulator (`firebase emulators:start --only hosting`) if you want the `/auth/sso/callback` → `/auth/callback.html` rewrite locally.

To deploy to Firebase Hosting:

```bash
firebase deploy --only hosting
firebase deploy --only firestore:rules,firestore:indexes
```

---

## Automation & CI/CD

| Workflow | File | Trigger | Output |
| :--- | :--- | :--- | :--- |
| **Android APK Build** | [`.github/workflows/build-apk.yml`](./.github/workflows/build-apk.yml) | Push to `main`/`master` (ignores SEO paths) or manual dispatch | Uploads `Academix-apk` debug APK artifact |
| **SEO Build & Sync** | [`.github/workflows/seo-build.yml`](./.github/workflows/seo-build.yml) | Daily cron (`02:00 UTC`), manual dispatch, or `seo-update` repository dispatch | Rebuilds & validates `/notes/`, `sitemap.xml`, `robots.txt` and commits changes |

---

## Documentation

- **[Architecture Guide](./docs/ARCHITECTURE.md)** — Layer diagram, Firestore ER schema, routing lifecycle, Service Worker caching strategy, and Android WebView bridge.
- **[Authentication & SSO](./docs/AUTHENTICATION.md)** — OAuth 2.0 + PKCE (`S256`) sequence, deferred token confirmation, returning-session flow, Switch Account, storage keys, and cache headers.
- **[Setup & Deployment](./docs/SETUP_AND_DEPLOYMENT.md)** — Firebase configuration, Google Drive uploader setup, GitHub Actions secrets, Android signing, and local SEO builds.
- **[SEO Implementation](./SEO_IMPLEMENTATION.md)** — Detailed programmatic SEO architecture, Google Search Console guide, and automated validation suite.

---

## Security & Privacy Highlights

- **No password storage:** Authentication is delegated exclusively to Syntax Syndicate via OAuth 2.0 + PKCE (`S256`).
- **Deferred session activation:** The callback page holds tokens only in memory until the user explicitly clicks **Continue**.
- **Strict Firestore rules:** Role-based access (`isAdmin()`, `isOwner()`, `notBlocked()`) prevents privilege escalation, enforces view-only student reads, and restricts contribution edits/deletions to owners while `pending` or `rejected`.
- **Safe SEO triggers:** No GitHub tokens are ever stored in Firestore `settings/app` (which signed-in students can read).
- **No-store auth headers:** `firebase.json` serves `/auth/sso/callback`, `/auth/callback.html`, `/auth/callback.js`, and `/js/auth-bridge.js` with `Cache-Control: no-store`.
- **View-only study platform:** Downloads, printing, and file sharing are intentionally disabled in the reader to respect contributors.

---

<div align="center">

Built by **Syntax Syndicate** · [academix.syntaxsyndicate.co.in](https://academix.syntaxsyndicate.co.in)

*Made for personal student study.*

</div>

