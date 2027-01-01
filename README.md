<div align="center">

<img src="./icons/icon-192.png" alt="Academix Logo" width="96" height="96" />

# Academix

**Your Notes. One Place.**

A calm, view-only engineering notes library, installable web app (PWA), and Android app — organized by year, semester, and branch, with curated notes PDFs, PYQs, formula sheets, syllabi, and student contributions.

[![Live Site](https://img.shields.io/badge/Live-academix.syntaxsyndicate.co.in-FF4F18?style=flat-square&logo=googlechrome&logoColor=white)](https://academix.syntaxsyndicate.co.in)
[![PWA Ready](https://img.shields.io/badge/PWA-Offline%20Ready-141517?style=flat-square&logo=pwa&logoColor=white)](./manifest.json)
[![Android](https://img.shields.io/badge/Android-App%20Supported-3DDC84?style=flat-square&logo=android&logoColor=white)](./install-app/)
[![Frontend](https://img.shields.io/badge/Frontend-Vanilla%20ES%20Modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black)](./index.html)
[![SEO Catalog](https://img.shields.io/badge/Catalog-31%20Public%20URLs-0EA5E9?style=flat-square&logo=googlesearchconsole&logoColor=white)](https://academix.syntaxsyndicate.co.in/notes/)

[Live App](https://academix.syntaxsyndicate.co.in) · [Published Notes Catalog](https://academix.syntaxsyndicate.co.in/notes/) · [Architecture](./docs/ARCHITECTURE.md) · [Getting Started](./docs/SETUP_AND_DEPLOYMENT.md)

</div>

---

## Highlights

| Category | What Academix Offers |
| :--- | :--- |
| **Structured Library** | Browse subjects neatly organized by **Year → Semester → Branch**, with verified main notes first alongside PYQs, formula sheets, syllabi, lab manuals, and assignments. |
| **View-Only Reader** | Distraction-free document viewer with bookmarks, recently viewed history, and module-by-module completion tracking. |
| **Student Contributions** | Students can submit notes PDFs for review and track submission status directly inside Academix. |
| **Installable Experience** | Clean Light and Coal Black Dark themes, offline-ready Progressive Web App support, and a companion Android app. |
| **Public Subject Catalog** | Static, search-friendly subject and branch pages under `/notes/` with clean navigation back into the app. |
| **Centralized Accounts** | Accounts are managed externally through [Syntax Syndicate](https://syntaxsyndicate.co.in) — no passwords are stored inside Academix. |

---

## High-Level Architecture

```mermaid
flowchart TB
    subgraph Users["Users & Devices"]
        Web["Web Browser / Installable PWA"]
        Mobile["Android App"]
        Search["Search Engines / Public Visitors"]
    end

    subgraph Platform["Academix Platform"]
        UI["Frontend App Shell (HTML / CSS / ES Modules)"]
        Catalog["Static Notes Catalog (/notes/)"]
        SW["Offline App Shell Cache"]
    end

    subgraph Cloud["Cloud & Automation"]
        Backend["Cloud Backend & Hosting"]
        Storage["Document Hosting"]
        CI["Automated Build & Catalog Sync"]
    end

    Web --> UI
    Mobile --> UI
    Search --> Catalog
    UI --- SW
    UI <--> Backend
    UI <--> Storage
    Catalog --> UI
    Backend --> CI --> Catalog
```

---

## Student & Contribution Workflow

```mermaid
flowchart LR
    Browse["Browse Year / Sem / Branch"] --> Study["Open Notes & Track Modules"]
    Study --> Save["Bookmark & Revisit Recents"]
    Study -.-> Submit["Submit Notes for Review"]
    Submit --> Review["Editorial Review"]
    Review -->|Approved| Library["Published to Subject Library"]
    Review -->|Needs Changes| Resubmit["Feedback Shown to Contributor"]
```

---

## Public & App Overview

| Area | Access | Purpose |
| :--- | :--- | :--- |
| `/` | Public | Landing page and entry point to Academix |
| `/notes/` | Public | Static catalog index for subjects and branches |
| `/notes/{subject-slug}/` | Public | Search-friendly subject overview pages with syllabus units |
| `/install-app/` | Public | App installation guide for mobile and desktop |
| **Home & Library** | Students | Subject search, continue studying, and year/semester/branch filters |
| **Subject & Viewer** | Students | Syllabus units, completion tracker, and view-only PDF reader |
| **Bookmarks & Profile** | Students | Saved resources, study preferences, theme toggle, and account controls |
| **Contribute & About** | Students | Notes submission workflow, contributor credits, and policies |

---

## Project Layout

```text
.
├── index.html                    # Main web app shell & metadata
├── manifest.json                 # PWA manifest & icons
├── sw.js                         # Service worker for offline app shell
├── 404.html                      # Fallback page with catalog links
├── css/                          # Modular stylesheets & light/dark themes
├── js/                           # Application modules, state, UI & views
│   ├── pages/                    # Student screens and management views
│   └── services/                 # Document & catalog helper services
├── app/                          # Companion Android project
├── seo/                          # Static catalog generator & validator
├── notes/                        # Generated public subject & branch pages
├── install-app/                  # Standalone app install page
├── icons/                        # Brand icons, favicons & social previews
├── docs/                         # High-level project documentation
│   ├── ARCHITECTURE.md           # Conceptual architecture & data overview
│   └── SETUP_AND_DEPLOYMENT.md   # Local preview & publishing overview
├── robots.txt                    # Search crawler directives
└── sitemap.xml                   # Public sitemap (31 canonical URLs)
```

---

## Quick Start (Local Preview)

Academix uses native browser ES modules with **no build step required** for the frontend.

```bash
# 1. Clone the repository
git clone https://github.com/PiyushKoli04/Academix.git
cd Academix

# 2. Start a local static server
npx serve . -l 5500
# or: python -m http.server 5500
```

See [docs/SETUP_AND_DEPLOYMENT.md](./docs/SETUP_AND_DEPLOYMENT.md) for more details on local preview and catalog tooling.

---

## Documentation

- **[Architecture Overview](./docs/ARCHITECTURE.md)** — Conceptual layers, routing overview, high-level data organization, offline support, and mobile packaging.
- **[Setup & Deployment](./docs/SETUP_AND_DEPLOYMENT.md)** — Local preview instructions, SEO catalog generation/validation, and general deployment notes.

---

## Respecting Contributors

Academix is designed strictly for **personal study**. Downloads, printing, and file redistribution are intentionally disabled inside the reader to respect the students and contributors who share their notes.

---

<div align="center">

Built by **Syntax Syndicate** · [academix.syntaxsyndicate.co.in](https://academix.syntaxsyndicate.co.in)

*Made for personal student study.*

</div>
