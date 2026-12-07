<!-- README.md -->

# Chaotic Neutral Myco Tracker

**Current version:** v1.1.8  
**Current development:** v1.1.8 web release; native installers are published separately.  
**Platforms:** Web, Windows desktop and Android. Native release packages are published separately from web deployments.

Chaotic Neutral Myco Tracker is a full-stack cultivation notebook for mushroom growers. It combines **grow tracking, SOP/workflow tools, inventory/COG, strain profiles, tasks, analytics, photos, contamination logging, printable SOPs, and backups** into one app built with React, Firebase, Capacitor Android tooling, and a Tauri Windows client.

This repo powers:

- The **web app** deployed from GitHub through Vercel.
- The **Windows desktop app** built with Tauri v2 and NSIS.
- The **Android build pipeline** built with Capacitor and Gradle.

> **Compliance note:** This project is a recordkeeping, workflow, and inventory tool. Users are responsible for following all local, state, and federal laws that apply to their cultivation, research, business, or personal use.

---

## Current release (v1.1.8)

- Separate grow format and recipe selection, with stage-date editing and lifecycle checks.
- Recipe validation on create/edit, live scaled previews and a read-only all-recipes validation report.
- Saved-recipe-based calculators with inventory and costing comparisons; whole-count container rounding.
- Inventory consumption, harvest traceability and finished-inventory cost accounting corrections.
- Scanner, labels, grow views, analytics, tasks and modal layout refinements.
- Sandbox issue reporting is development-only and requires explicit sandbox and emulator settings.

## What changed in v1.1.x

### v1.1.7

- Stage date repair, separate grow formats, record integrity and interface refinements.
- Historical allocation costs and harvest provenance improvements.

### v1.1.6

- Official download center with live release information.
- Default-enabled native update checks, Android download/installation controls and Windows signed startup updates.
- Persistent automatic-update preference.

### v1.1.5

- Unified application update checks and native improvements.
- Mobile scanner, grow, inventory and label layout improvements.

### v1.1.4

- Fixed Android release automation so unsigned debug builds still complete when signing secrets are unavailable.
- Kept signed APK/AAB generation conditional on configured keystore secrets.
- Preserved the Node 24 and Java 21 workflow baseline.

### v1.1.3

- Refreshed GitHub Actions release automation for desktop and Android builds.
- Updated workflow Node setup to Node 24 while allowing local/project Node engines from Node 20 through Node 24.
- Fixed Tauri release automation by using a valid CI value instead of `CI=1`.
- Fixed Android CI by using Java 21 for Capacitor/Android source compatibility.
- Added Android release asset attachment to GitHub Releases when tag builds produce APK/AAB files.
- Moved E2E to manual workflow dispatch until the GitHub Actions Playwright hang is fully diagnosed.

### v1.1.2

- Added a release automation validation tag after the v1.1.1 metadata cleanup.
- Confirmed release workflow issues that were fixed in v1.1.3.

### v1.1.1

- Aligned public version metadata across `package.json`, `package-lock.json`, and `src-tauri/tauri.conf.json`.
- Completed and refreshed the public README.
- Added a changelog for release history and public-facing notes.

### v1.1.0 SOP Workflow Operations

- Added SOP / Workflow Toolkit inside the existing Recipes area.
- Added Agar, LC, Grain, and Bulk workflow templates.
- Added SAB / FFU clean-work checklist support.
- Added LC, popcorn pressure-cook hydration, grain batch, CVG, and spawn-ratio calculators.
- Added printable SOP packets and browser print isolation fixes.
- Added strain-specific cultivation profile fields.
- Added environmental targets per stage and global defaults.
- Added structured lab notes tied to grows.
- Added contamination logging, cleanup checklist, and photo evidence support.
- Added contamination analytics and reporting.
- Added SOP-started grow creation.
- Added optional SOP task generation.
- Added per-grow SOP run checklist tracking.
- Added SOP workflow analytics.
- Added dedicated SOP Playwright regression coverage.

---

## Core Features

### Grow Management

- Multi-stage grow tracking:
  - Agar / LC / Grain: `Inoculated → Colonizing → Colonized`
  - Bulk: `Inoculated → Colonizing → Colonized → Fruiting → Harvesting → Harvested`
- Per-grow timeline with stage dates and history.
- Wet and dry yield tracking per flush.
- Lineage system for agar → LC → grain → bulk workflows.
- Parent cost roll-up for true cost from source material to harvest.
- Per-grow notes, structured lab notes, and exportable logbook context.
- Photo uploads and grow photo timeline.
- Contamination status, logs, cleanup tracking, and evidence photos.

### SOP / Workflow Toolkit

- User-created, saved workflows for Agar, LC, Grain and Bulk processes; templates are not automatically seeded.
- Clean-work checklists for SAB / FFU style workflows.
- Saved-recipe scaling, inventory comparisons and cost previews.
- Printable SOP packets from workflow templates.
- Start new grows directly from SOP templates.
- Optional task generation from SOP templates.
- Per-grow SOP run checklist tracking.

### Tasks, Calendar, and Reminders

- Task manager for cultivation work.
- Due dates, status, recurring-task support, and basic reminders.
- SOP-generated task support.
- Calendar / timeline view combining grows and tasks.

### Cost of Goods and Inventory

- Supply inventory with quantity, unit, and cost tracking.
- Recipe builder using supplies, with live validation and a read-only audit of existing recipes.
- Automatic inventory deduction when recipes are used.
- Cost roll-up from parent grows.
- Inventory history and audit-style exports.
- COG analytics and CSV exports.

### Strain Library

- Strain records with notes, profile fields, genetics context, and aggregate stats.
- Strain-specific cultivation profiles.
- Workflow, grain, substrate, clean-work, timing, and environmental preferences.
- Photo and notes support per strain.

### Analytics and Reporting

- Stage distribution reporting.
- Yield analytics by grow and strain.
- Cost vs yield views.
- Contamination analytics and cleanup reporting.
- SOP workflow analytics and checklist completion summaries.
- CSV, JSON, and text-style exports where supported.

### Labels and Printing

- Avery-style label printing.
- Configurable grow label fields.
- SOP browser print support.
- Printable SOP packets without requiring a PDF dependency.

### Settings, Backups, and Offline Behavior

- Dark mode, theme/accent, and accessibility controls.
- Firebase backup/export/import support.
- Local cache tools.
- Delete grow-only data and delete-all-data reset tools.
- Desktop app designed to tolerate offline or flaky network use.

---

## Tech Stack

- **Frontend:** React 19, Vite 8, Tailwind CSS 4, Recharts 3.
- **Backend:** Firebase Auth, Firestore, Storage and callable Cloud Functions (Node 22).
- **Desktop:** Tauri v2, WebView2, NSIS installer.
- **Android:** Capacitor, Gradle, Android SDK.
- **Testing:** Playwright E2E regression coverage.
- **Deployment:** GitHub main branch to Vercel production.

---

## Getting Started

### Prerequisites

- Node.js 24 for frontend tooling; Node.js 22 for Firebase Functions runtime
- npm
- Git
- Rust toolchain and Cargo for desktop builds
- Tauri CLI for desktop builds
- Java 21 and Android SDK for Android builds
- Windows 10/11 with WebView2 runtime for the Windows desktop app

### Install dependencies

```bash
npm ci
```

### Run the web app locally

```bash
npm run dev
```

The Vite dev server runs on:

```text
http://127.0.0.1:5173
```

### Build the web app

```bash
npm run build
```

### Preview the production build locally

```bash
npm run preview
```

### Run Playwright tests

Install browsers first if needed:

```bash
npm run test:e2e:install
```

Run the full regression suite locally:

```bash
npm run test:e2e:regression
```

Run the CI-style regression command:

```bash
npm run test:e2e:regression:ci
```

Run individual suites:

```bash
npm run test:e2e:lifecycle
npm run test:e2e:sop
```

### Desktop development

```bash
npm run tauri:dev
```

### Desktop production build

```bash
npm run desktop:build
```

### Android sync

```bash
npm run android:sync
```

---

## Current Regression Coverage

Playwright covers lifecycle, SOP, subscription and regression flows. Unit coverage includes record integrity, recipe choices, stage dates, scanner labels, application updates and sandbox screenshot handling. Run focused Node tests with:

```bash
node --test tests/unit/*.mjs
```

Firebase Functions checks:

```bash
npm --prefix functions ci
npm --prefix functions run check
npm --prefix functions test
```

The current local release check is:

```bash
npm run release:check
```

The full lifecycle/SOP regression remains:

```bash
npm run test:e2e:regression
```

E2E in GitHub Actions is currently manual-dispatch only while the Playwright CI hang is investigated.

---

## Deployment Notes

### Web

The web app is deployed through Vercel from the GitHub `main` branch.

Production deployments must use production Firebase configuration, not emulator or sandbox settings. Firebase Functions are deployed separately from Vercel; coordinate backend changes before publishing dependent frontend changes. Native installers require a separate signed release.

Useful commands:

```bash
npm run build
npx vercel --prod --force
```

### Desktop

The desktop app uses Tauri v2 and reads desktop version metadata from:

```text
src-tauri/tauri.conf.json
```

The updater endpoint is configured to read the latest release metadata from GitHub Releases.

### Android

The Android workflow builds through Capacitor and Gradle with Java 21. Tag builds attach Android artifacts to the GitHub Release when APK/AAB files are produced.

---

## Release History

See [`CHANGELOG.md`](./CHANGELOG.md).

---

## Repository

```text
ChaoticNeutralMyco/mushroom-tracker-app
```

