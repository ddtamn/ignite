# Changelog

All notable changes to Ignite are recorded here. This project is in alpha, so behavior and file formats may change with a documented migration.

## Unreleased — Phase 6

- Added the Signature, Corporate, and Energy stage themes behind a shared renderer registry.
- Added light/dark Corporate and event color presets, organizer logo management, and simulated previews for ceremony states.
- Added three editable showcase event presets without replacing user-created events.
- Theme selection is blocked while the active ceremony is outside READY; ceremony authority, countdown commitment, and Video Reveal behavior remain shared.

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
