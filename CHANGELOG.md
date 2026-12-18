# Changelog

All notable changes to Ignite are recorded here. This project is in alpha, so behavior and file formats may change with a documented migration.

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
