# Testing Strategy

## Evidence categories

Report results as one of:

- **Automated:** Vitest, Playwright, type checking, lint, or production build.
- **Simulated:** Playwright fake camera/video or the Demo Mode provider.
- **Real hardware:** a physical webcam, the named browser/OS/device, and the tested Display topology.

Simulated visibility changes and fake camera input are not proof of real browser background policy or physical tracking. Always state the environment and limits.

## Automated coverage

### Unit and integration

Vitest covers domain schemas and transitions, ActivationEngine/CeremonyEngine, hold and commitment safety, tracking geometry/gesture/continuity/stale protection, MediaPipe-facing pipeline contracts, Display/Operator protocol, snapshot sequence handling, IndexedDB and event import/export, video playback planning, diagnostic report privacy, theme registry/palette/showcase presets, renderer selection, and the READY-only active-theme guard.

Run:

```sh
pnpm exec vitest run
```

### Browser components and end-to-end

Playwright covers Operator/Display startup and reconnect, exclusive runtime ownership, command ACK/deduplication, camera lifecycle/handoff, Demo and simulated tracking, hold/countdown/launch, reset/emergency behavior, video preflight and direct Reveal, playback deduplication/final-frame retention, invalid-video fallback, event portability, dashboard color mode, additive showcase creation/duplication/export, Appearance theme/palette persistence, simulated state previews, and a theme-enabled Demo Mode ceremony.

The E2E harness uses a fake camera and creates a synthetic video at test time. Tests verify browser logic; they do not establish hardware tracking or fullscreen lifecycle behavior.

Run:

```sh
pnpm test:e2e
```

### Static and production checks

```sh
pnpm check
pnpm lint
pnpm build
```

The CI workflow runs frozen-lockfile installation, prepares local runtime assets, installs Chromium, then runs type checking, lint, unit/integration and E2E tests, and a production build.

For the full local suite:

```sh
pnpm test
pnpm check
pnpm lint
pnpm build
```

The E2E configuration starts and stops its own temporary server. A separate development server is not required.

## Local alpha-preparation verification — 19 Dec 2026

- `pnpm install --frozen-lockfile`: passed.
- `pnpm assets:prepare`: passed; pinned local model, WASM, font, and generated audio were present/prepared.
- `pnpm check`: passed with 0 errors and 0 warnings.
- `pnpm lint`: passed. Biome emitted one informational deprecation notice for the existing `linter.rules.recommended` configuration key.
- `pnpm test`: passed, 19 Vitest files / 182 unit and integration tests, plus 25/25 Chromium Playwright E2E tests.
- `pnpm build`: passed; the static production site was written to `build/`.

Playwright used a fake camera and generated test video. This result is automated/simulated evidence and does not replace the maintainer's separate real-webcam fullscreen test.

## Regression requirements

Every runtime or ceremony change should preserve coverage for:

- One Display runtime owner; no second camera stream, inference pipeline, ceremony engine, or launch.
- Operator/Display connection, command acknowledgement, retries, snapshot session/sequence checks, and reload recovery.
- Camera handoff, device fault handling, stale frame/source/generation rejection, and hold safety before commitment.
- Hold commitment, monotonic countdown, hand release after commitment, Cancel, Emergency Stop, and Reset.
- Native Reveal when no valid video is configured.
- Direct fullscreen Video Reveal when video is valid, with no native overlay, one playback per launch, audio ownership, final-frame retention, reset, emergency stop, fallback, and reload/reconnect deduplication.
- Signature, Corporate, and Energy registry mappings; distinct Canvas 2D scene rendering; light/dark Corporate palettes; organizer logo rendering; and preview isolation from the authoritative ceremony state.
- Active theme changes are rejected outside READY. Showcase presets create new events without modifying the previously active event.
- Offline event portability and local runtime assets.

## Phase 6 visual review

Review all three themes at 1920 × 1080 and 1366 × 768 in Appearance's simulated preview, then on the production Display in Demo Mode. Cover Standby, actual simulated zone entry/hold, COUNTDOWN, Launch, and Native Reveal. Confirm the sample preset can be edited, duplicated, and exported. Confirm Video Reveal still covers every theme with no overlay. Label these as automated/simulated unless a physical webcam and display were used.

### Phase 6 local review — 19 Dec 2026

- Full verification passed: 22 Vitest files / 194 unit and integration tests; 26/26 Chromium Playwright E2E tests; `pnpm check` with 0 errors and 0 warnings; `pnpm lint`; and `pnpm build` using the static adapter.
- Biome reported one informational deprecation notice for the existing `linter.rules.recommended` key; lint completed with no findings.
- Reviewed the local production build in Chromium: Signature, Corporate dark, and Energy in simulated holding and native reveal at 1920 × 1080, and countdown at 1366 × 768; Corporate light was also reviewed at 1920 × 1080. The countdown previews showed only the countdown focal point.
- This visual pass used Appearance's simulated scene data. It is not real-camera, projector, videowall, or fullscreen hardware validation.

## Real hardware validation

The maintainer reports production Display-owned Live Mode with a real webcam in fullscreen **PASS** on one setup. The earlier Operator-owned fullscreen failure's exact pipeline root cause remains **unconfirmed** because the failed run had no diagnostic export.

Broader validation remains pending:

- Brave, then Chrome and Edge with exact browser/OS versions.
- Windowed, focused, covered, fullscreen same-monitor, fullscreen external-monitor, minimized Operator, and repeated focus switching.
- Live Mode and Demo Mode under comparable layouts, clearly marked as physical or simulated.
- Camera track/video-time, capture, Worker receipt/inference, accepted tracking, activation, ceremony ticks, snapshots, and actual render calls.
- One- and two-hand behavior, zone entry/exit, tracking loss before commitment, countdown after commitment, duplicate-launch guards, Reset, and Emergency Stop.
- Long-duration fullscreen operation and resource/thermal observation.

Use the [manual acceptance runbook](MANUAL-ACCEPTANCE-PHASE-4-5.md), [diagnostic investigation report](investigations/2026-12-18-fullscreen-runtime-investigation.md), and [benchmark procedure](benchmarks/README.md). Do not store camera recordings, frames, landmarks, or palm positions in reports.

## Release gate

- [ ] Automated unit/integration and E2E suites pass.
- [ ] Type checking, lint, and production build pass.
- [ ] Local production Operator and Display smoke checks pass.
- [ ] Hardware report records device, browser, mode, monitor layout, and tested cases separately from simulated results.
- [ ] License/copyright and third-party asset review is complete.
- [ ] Maintainer approves publication.

Production fullscreen has passed on one maintainer-tested setup. This does not complete the broad hardware or commercial event readiness gates.
