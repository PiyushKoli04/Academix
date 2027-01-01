# Academix Architecture Overview

This document gives a high-level, conceptual overview of how **Academix** is structured across the web app, companion Android app, offline cache, and static subject catalog.

---

## 1. Layered Design

```mermaid
flowchart TB
    subgraph UI["Presentation Layer"]
        HTML["App Shell & Public Static Pages"]
        CSS["Modular Stylesheets (Light & Dark Themes)"]
    end

    subgraph App["Application Layer (ES Modules)"]
        Router["Navigation & App Lifecycle"]
        State["Client State & Preferences"]
        Views["Student & Management Views"]
    end

    subgraph Data["Platform Services"]
        Cloud["Cloud Backend & Storage"]
        Docs["Document Hosting"]
        Cache["Offline App Shell Cache"]
        SEO["Static Catalog Generator"]
    end

    HTML --> Router
    CSS --> HTML
    Router --> Views
    Views --> State
    Views --> Cloud
    Views --> Docs
    UI --- Cache
    Cloud --> SEO
```

---

## 2. User Journey & Navigation

Academix combines static, crawlable public pages with an interactive single-page experience for students:

```mermaid
flowchart LR
    Visitor(["Visitor"]) --> Entry["Landing Page (/) or Catalog (/notes/)"]
    Entry --> Browse["Select Year, Semester & Branch"]
    Browse --> Subject["Open Subject Page"]
    Subject --> Reader["View-Only PDF Reader"]
    Subject --> Progress["Track Completed Units"]
    Reader --> Bookmarks["Save to Bookmarks"]
```

- **Public pages** (`/`, `/notes/`, `/notes/{subject-slug}/`, `/install-app/`) load cleanly as static HTML for fast first paint and search visibility.
- **Interactive views** handle filtering, search, progress tracking, bookmarks, theming, and submissions without full page reloads.

---

## 3. High-Level Data Organization

```mermaid
erDiagram
    YEARS ||--o{ SUBJECTS : groups
    BRANCHES }o--o{ SUBJECTS : categorizes
    SUBJECTS ||--o{ DOCUMENTS : includes
    SUBJECTS ||--o{ CONTRIBUTIONS : receives
    CONTRIBUTORS ||--o{ DOCUMENTS : credited_on

    YEARS {
        string name
        array semesters
    }

    BRANCHES {
        string name
        string shortName
    }

    SUBJECTS {
        string name
        string code
        array modules
    }

    DOCUMENTS {
        string title
        string type
        boolean isMain
    }

    CONTRIBUTIONS {
        string title
        string status
    }

    CONTRIBUTORS {
        string name
        string role
        number uploadsCount
    }
```

### Content Categories

Each subject supports a verified **Main Notes** PDF plus helping resources:
- Previous Year Question Papers (**PYQs**)
- **Formula Sheets**
- **Syllabi**
- **Lab Manuals**
- **Assignments** and supplementary documents

---

## 4. Progressive Web App & Offline Support

- Installable directly from supported desktop and mobile browsers via [`manifest.json`](../manifest.json).
- Uses a service worker (`sw.js`) to cache the static app shell and fonts for faster repeat visits and graceful offline fallback.
- Respects user-selected **Light** and **Coal Black Dark** themes.

---

## 5. Companion Android App

A lightweight Android wrapper packages Academix for mobile users who prefer installing an APK. It reuses the same web experience so updates to notes, subjects, and the interface are available across both web and mobile without separate frontend codebases.
