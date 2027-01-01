# Setup & Deployment Overview

General instructions for previewing **Academix** locally and working with the static catalog tooling.

> **Security note:** Never commit API secrets, service account credentials, private keystores, or environment files to a public repository. Keep all sensitive configuration outside version control.

---

## 1. Prerequisites

| Tool | Needed For |
| :--- | :--- |
| **Modern Web Browser** | Viewing the web app |
| **Local HTTP Server** (`npx serve` or Python) | Serving ES modules locally |
| **Node.js 18+** | Running the static catalog generator and validator |
| **Java 17 & Gradle** | Optional local Android builds |

---

## 2. Local Preview

The frontend uses native ES modules with no bundler required:

```bash
# Clone the repository
git clone https://github.com/PiyushKoli04/Academix.git
cd Academix

# Serve locally
npx serve . -l 5500
# or
python -m http.server 5500
```

Open `http://localhost:5500` in your browser.

---

## 3. Static Catalog Tooling (`seo/`)

Public subject and branch pages under `notes/`, along with `sitemap.xml` and `robots.txt`, are generated from catalog data and validated automatically:

```bash
cd seo
npm install

# Generate from an exported catalog JSON file
node generate.js --input path/to/catalog.json

# Validate generated pages, sitemap, and crawler directives
node validate.js
```

---

## 4. Basic Checks Before Publishing

```bash
# Check syntax of key scripts
node --check js/app.js
node --check sw.js
```

When updating static assets cached by the service worker, bump the cache version in [`sw.js`](../sw.js) so returning visitors pick up the latest version cleanly.

---

## 5. Automated Workflows

The repository includes automated workflows for:
- **Static catalog synchronization** — refreshes generated pages under `notes/`, `sitemap.xml`, and `robots.txt`, then validates output quality.
- **Android build packaging** — compiles the companion Android app into an installable build artifact.
