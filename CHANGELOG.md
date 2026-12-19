# Changelog

All notable changes to Ignite are recorded here. This project is in alpha, so behavior and file formats may change with a documented migration.

## Unreleased

## 0.2.0-alpha — Phase 6

> Early Development / Alpha. The maintainer reports that the Phase 6 application worked in direct testing. Automated browser tests use simulated tracking; broad browser, camera, and display hardware compatibility and commercial event readiness are not fully validated.

### Added

- Added distinct Signature, Corporate, and Energy ceremony stage themes using one shared renderer registry and ceremony lifecycle.
- Added Corporate light/dark palettes, editable theme colors, organizer-logo support, and simulated ceremony-state previews in Appearance.
- Added Ignite Signature Showcase, Corporate Launch Demo, and Energy Product Launch Demo as new editable event presets.

### Preserved

- Theme selection is blocked while the active ceremony is outside READY.
- Display remains the single authoritative runtime. Countdown commitment and fullscreen Video Reveal behavior are unchanged.
- No event schema migration or new runtime dependency was required.

## 0.1.0-alpha — initial alpha release

> Early Development: Phases 0–5 are implemented. The maintainer has manually tested production Live Mode with a real webcam in fullscreen on one setup. The full hardware/browser matrix and commercial event operation have not been fully validated. Phases 6–8 remain on the roadmap.

### Added

- Operator Dashboard and fullscreen Ceremony Display.
- Display-owned live camera, MediaPipe inference, tracking, activation, ceremony state, rendering, and media playback.
- One-to-one activation zones, validated open-palm holds, tracking grace, monotonic countdown, and explicit Cancel/Emergency Stop.
- Native Reveal and fullscreen Video Reveal with preflight, direct transition at countdown zero, one-play behavior, final-frame retention, and reset.
- Local event, calibration, and asset storage with `.weblwk` import/export compatibility.
- Live and Demo modes, camera calibration, local diagnostics, and operator theme controls.
- Offline runtime asset preparation and local static server.
