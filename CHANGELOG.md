<!-- CHANGELOG.md -->
# Changelog

All notable public-facing changes for Chaotic Neutral Myco Tracker are tracked here.

## v1.1.8 - 2026-12-07

### Added

- Recipe validation, scaled preview and read-only validation report.
- Grow-format and recipe-choice separation, stage date validation and record-integrity helpers.
- Development-only sandbox issue reporting with screenshots.

### Changed

- Saved-recipe-based workflow calculators and whole-count quantity handling.
- Inventory consumption previews, grow costs, harvest traceability and finished-inventory package cost accounting.
- Grow forms, lists, timelines, scanner, labels, tasks, analytics and modal presentation.

### Release verification

- Web build, focused Node unit tests and Firebase Functions unit tests are part of the release review.
- Vercel web deployment, Firebase Functions deployment and native releases are separate operations.

## v1.1.7 - 2026-12-07

### Changed

- Stage date validation and historical date repair preserve recorded lifecycle history.
- Physical grow formats and recipe choices are independent, with clearer dashboard, list, timeline and label presentation.
- Shared dialogs, mobile layouts, controls and barcode scanning are more consistent.
- Saved allocation costs, harvest provenance, and inventory analytics retain historical values and avoid double counting.
- Trusted finished-inventory service records the package unit cost on movements; its Firebase deployment is separate from the web release.

### Testing

- Added focused regression checks for stage dates, scanner behavior, record integrity, and grow-format choices.
- Local issue reporting remains restricted to the development sandbox.

## v1.1.6

- Added official download center, automatic native updates, Android verified APK downloads and installation controls, and Windows signed startup updates.
- Added persistent update preferences and improved update settings.

## v1.1.5

- Unified application updates and improved native reliability, scanner, grow, inventory and label layouts.

## v1.1.4 - 2026-05-23

### Changed

- Fixed Android release automation so missing signing secrets no longer fail the workflow.
- Android workflow now always builds and uploads a debug APK.
- Signed release APK/AAB builds now run only when Android keystore secrets are configured.
- Kept Node 24 and Java 21 workflow updates from v1.1.3.

### Notes

- Desktop installer automation was already validated in v1.1.3.
- No app behavior or cultivation logic was intentionally changed in this version.

## v1.1.3 - 2026-05-23

### Changed

- Refreshed GitHub Actions release automation for desktop and Android builds.
- Updated workflow Node setup to Node 24 while allowing local/project Node engines from Node 20 through Node 24.
- Fixed Tauri release automation by using a valid CI value instead of `CI=1`.
- Fixed Android CI by using Java 21 for Capacitor/Android source compatibility.
- Added Android release asset attachment to GitHub Releases when tag builds produce APK/AAB files.
- Moved E2E to manual workflow dispatch until the GitHub Actions Playwright hang is fully diagnosed.

### Notes

- This is a release automation maintenance update.
- No app behavior or cultivation logic was intentionally changed in this version.

## v1.1.2 - 2026-05-23

### Changed

- Added a release automation validation tag after the v1.1.1 public metadata cleanup.
- Confirmed release workflow issues that were fixed in v1.1.3.

### Notes

- No app behavior or cultivation logic was intentionally changed in this version.

## v1.1.1 - 2026-05-23

### Changed

- Completed and refreshed the public README so new users see accurate setup, feature, testing, deployment, and release information.
- Aligned app metadata to v1.1.1 in:
  - `package.json`
  - `package-lock.json`
  - `src-tauri/tauri.conf.json`
- Added this changelog for clearer release history.

### Notes

- This is a documentation and release-metadata cleanup on top of the v1.1.0 SOP/workflow milestone.
- No app behavior or cultivation logic was intentionally changed in this version.

## v1.1.0 - 2026-05-22

### Added

- SOP / Workflow Toolkit inside the existing Recipes area.
- Agar, LC, Grain, and Bulk workflow templates.
- SAB / FFU clean-work checklist support.
- LC, popcorn pressure-cook hydration, grain batch, CVG, and spawn-ratio calculators.
- Printable SOP packets and browser print isolation fixes.
- Strain-specific cultivation profile fields.
- Environmental targets per stage and global defaults.
- Structured lab notes tied to grows.
- Contamination logging tied to grows.
- Contamination cleanup checklist and photo evidence support.
- Contamination analytics and reporting.
- SOP-started grow creation.
- Optional SOP task generation.
- Per-grow SOP run checklist tracking.
- SOP workflow analytics.
- Dedicated SOP Playwright regression coverage.

### Testing

- `npm run build`
- `npm run test:e2e:lifecycle`
- `npm run test:e2e:sop`
- `npm run test:e2e:regression`

## v1.0.x

### Added

- Core grow tracking.
- Inventory and Cost of Goods tracking.
- Recipe management.
- Strain library.
- Grow notes and photo support.
- Analytics and exports.
- Backup/import/export tooling.
- Tauri desktop build configuration.

