# ADR-0011: Hardware baseline and target browser matrix

- Status: Accepted by the owner on 2026-12-17
- Date: 2026-12-17

## Context

Performance claims need a specific laptop, camera, display, and browser. A measured result does not establish universal compatibility.

## Decision

1. Use an Intel Core i7-870, 8 GB RAM, NVIDIA GT 1030, and a 720p or 1080p UVC webcam as a low-end optimization baseline.
2. Target a 1920×1080 Ceremony Display, while preserving custom and ultrawide layouts.
3. Target Windows and Linux desktop environments.
4. Prioritize Brave for the current fullscreen retest; retain Chrome and Edge as compatibility targets. Their full hardware matrix remains pending.
5. The MVP supports one or two participants in the Operator UI. The engine supports up to four activation zones.
6. Report measured results for the exact hardware; do not infer compatibility from an E2E fake camera.

## Consequences

- Default capture targets 1280×720 at 30 FPS, with lower presets available.
- Performance and event readiness remain pending until the relevant hardware tests are recorded.
