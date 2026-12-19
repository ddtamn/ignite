# Ignite Architecture

- Version: 0.3
- Status: Display-owned runtime and three-theme presentation system included in `0.2.0-alpha`. The maintainer reported a real-webcam fullscreen PASS on one production setup on 2026-12-19 and successful direct Phase 6 testing. Broader hardware and commercial-event readiness remain unvalidated.
- Current runtime decision: [ADR-0013](adr/0013-display-owned-runtime-evaluation.md).

## Principles

1. One Display runtime owns ceremony state. Operator remains the only remote controller.
2. Domain transitions, activation rules, timing, and safety guards stay in TypeScript modules independent of Svelte presentation.
3. A single ceremony transition must create at most one launch identity.
4. Stale or out-of-order tracking frames never add hold progress.
5. Browser visibility and focus are diagnostics, not ceremony guards.
6. Native Reveal and Video Reveal share the same commitment and recovery semantics.
7. Themes are presentation-only; they do not own ceremony state, camera access, or activation rules.

## System context

```mermaid
flowchart LR
    Operator[Operator Dashboard<br/>events, calibration, commands] <-->|BroadcastChannel v2<br/>config, commands, ACKs, snapshots| Display[Ceremony Display<br/>single runtime owner]
    Display --> Camera[Webcam stream]
    Camera --> Capture[Frame capture]
    Capture --> Worker[MediaPipe Web Worker]
    Worker --> Tracking[TrackingPipeline]
    Tracking --> Activation[ActivationEngine]
    Activation --> Ceremony[CeremonyEngine and 50 ms tick]
    Ceremony --> Render[ThemeStage and Canvas 2D]
    Ceremony --> Media[Audio and video]
    Operator <--> IDB[(Same-origin IndexedDB)]
    Display <--> IDB
```

There is no backend. Both pages use the same local origin and browser storage partition. The Display acquires a runtime Web Lock before it creates the provider, CeremonySession, or scheduler. A second Display fails closed. The Operator has a separate single-controller lock.

## Runtime ownership

| Function | Owner | Notes |
|---|---|---|
| Event, appearance, calibration, asset management | Operator | Persists local configuration in IndexedDB and sends validated configuration to Display. |
| Live camera, frame capture, MediaPipe inference, tracking | Display | One stream and one provider. MediaPipe inference uses the existing Worker. |
| ActivationEngine, CeremonyEngine, tick scheduling | Display | One authoritative CeremonySession; 50 ms interval and `performance.now()`. |
| Rendering, SFX, Video Reveal | Display | `requestAnimationFrame` renders; it does not schedule business logic. |
| Commands and monitoring | Operator | Commands receive ACKs; Operator mirrors Display snapshots and status. |
| Calibration/Diagnostics camera preview | Operator, after handoff | Display first stops its provider and acknowledges `release-camera`; no overlapping stream. |

When Operator requests a live preview, Display sends a transient 320×180 frame about five times per second over the existing channel while Operator is visible and focused. The preview is not persisted. Demo Mode uses a simulated provider and never calls `getUserMedia`.

## Data flow

1. Operator opens `/operator`; Display opens `/display` and acquires the runtime lock. Neither page opens a camera merely because it loaded.
2. Operator sends validated event, calibration, camera, and activation-mode configuration.
3. An explicit Start Live or Arm command asks Display to acquire the camera. Camera permission is requested in the Display window.
4. Display captures frames and sends one in-flight `ImageBitmap` at a time to the MediaPipe Worker. Busy frames are dropped rather than queued.
5. TrackingPipeline validates frame generation, source, ordering, age, gesture, mapping, and zone assignment before ActivationEngine may advance hold.
6. CeremonyEngine evaluates the state transition on the Display main thread. A rejected or stale frame cannot commit a launch.
7. Display publishes the authoritative state, sequence, launch identity, provider status, and sanitized diagnostics. Operator uses that state to update its controls and monitoring.
8. Display loads event assets from same-origin IndexedDB and owns all ceremony audio and video playback.

## Tracking and activation

- MediaPipe Hand Landmarker runs in `VIDEO` mode with configured hand count and confidence thresholds.
- Capture prefers `requestVideoFrameCallback`; supported fallback scheduling remains in the provider.
- The Worker closes each transferred bitmap after inference. Stop/restart increments the provider generation so late results are rejected.
- The default result-age guard is 300 ms. A stale result never advances hold.
- Hand continuity uses palm-center proximity; handedness is only a tie-breaker and never proves identity.
- One hand maps to at most one zone and one zone accepts at most one hand. Zone enter/exit radii use hysteresis.
- Calibration stores the camera crop, mirror/rotation, and Display-space zones. Homography is not used in the MVP.
- The MVP detects valid hands, not distinct people. One person can place two hands in two zones.

## Ceremony state and commitment

The main path is `READY → ARMED → TRACKING → HOLDING → COUNTDOWN → LAUNCHING → REVEALED → RESETTING → READY`. Manual Mode does not require a camera.

Before commitment, every required zone must complete its configured hold. Tracking grace applies, incomplete hold resets on invalid activation or a tick gap, and stale frames receive no credit. Commitment occurs when all required holds finish.

After commitment, hands are no longer required. Hand release/loss, camera fault, or tick gap cannot cancel countdown. The monotonic countdown proceeds to one `launchId`. Operator Cancel and Emergency Stop remain available. If the Operator lock is lost before commitment, Display disarms and stops its provider. If it is lost after commitment, the ceremony continues; `Ctrl+Alt+Shift+E` on the Display is a local Emergency Stop fallback.

At COUNTDOWN, Display hides hands, zones, scanning, hold progress, and tracking instructions. The number is the focal point.

## Theme rendering boundary

`ThemeStage` selects a renderer from `src/lib/themes/registry.ts` using the event's `themeId`. Every renderer implements the shared `ThemeRenderer` lifecycle and consumes the same normalized `RenderScene`, `RenderStyle`, and `QualityLevel`. Signature preserves the original renderer; Corporate and Energy provide separate visual compositions. A theme renderer does not import or call ActivationEngine, CeremonyEngine, camera, or MediaPipe.

Appearance previews reuse `ThemeStage` with simulated zones and a selected visual state. They run without the live camera, do not create a second ceremony controller, and do not publish commands or snapshots. During COUNTDOWN the shared countdown layer removes all tracking feedback. When a valid video is configured, the shared Video Reveal layer covers every theme.

Theme IDs use the existing event schema. Appearance color presets populate the existing background/accent/ink fields. Event and organizer logos, backgrounds, typography, rendering quality, effect intensity, audio, and reveal media continue to use existing event configuration and `.weblwk` portability.

## Native Reveal and Video Reveal

- **Native Reveal:** after countdown, Display runs the existing cinematic Launch Sequence, then renders event branding and theme visuals.
- **Video Reveal:** if a video is configured and ready, countdown zero transitions directly to REVEALED. Display skips the Native Launch Sequence and launch SFX, then starts the existing event video from timestamp 0. The video is the only public content.
- Video uses the configured `mediaAssetId` and `mediaFit`; `cover` is the default and `contain` preserves the full frame with black letterboxing. It has no controls, plays once, follows event audio enable/volume, and holds the final decoded frame until Reset.
- Video assets preload before Arm. If preflight fails, Operator sees a warning and Arm is blocked. If playback fails after launch, Display falls back to Native Reveal and does not show technical errors to the audience.
- Video playback and completion are deduplicated by `launchId`, including Display reload. Reset and Emergency Stop stop playback and restore time zero.
- Test Playback uses the Appearance preview and never changes CeremonyEngine state.

## Display communication protocol

Production uses `BroadcastChannel('weblwk-ils.v2')` and protocol version 2. These identifiers remain stable for existing runtime compatibility.

Operator messages include configuration, commands, heartbeats, and controller identity. Display messages include hello, authoritative state snapshots, ACKs, status/diagnostics, optional preview frames, and bye. Command retries reuse `commandId`; Display returns a cached ACK for duplicates. Sequence and session checks reject stale commands and snapshots. Emergency Stop bypasses the normal command queue.

The channel transfers configuration, ceremony state, status, diagnostics, and an optional low-resolution preview Blob. It never transfers full camera recordings. Camera input and inference remain local to the browser.

## Recovery and failure behavior

| Condition | Display behavior |
|---|---|
| Duplicate Display | Refuse runtime ownership; do not open camera or CeremonyEngine. |
| Live provider fails before commitment | Disarm to READY, stop the provider, and report an actionable Operator warning. |
| Operator reload before commitment | A new `controllerSessionId` fences the old controller; incomplete state returns to READY. |
| Operator reload after commitment | Keep the same committed countdown and launch identity. |
| Display reload before commitment | Start safely in READY without auto-arm. |
| Display reload after commitment | Restore only a valid same-tab checkpoint matching event and configuration. Invalid or expired COUNTDOWN/LAUNCHING recovery warns Operator and blocks Arm until Reset. |
| Browser timer or Worker gap | Before commitment, incomplete hold resets. After commitment, monotonic elapsed time continues when the Display scheduler resumes. |
| Event video missing or invalid | Arm is blocked and Operator receives a warning; Native Reveal is the explicit safe fallback after runtime playback failure. |
| BroadcastChannel/Display runtime unavailable | Operator reports disconnected. Display-owned state does not move to a second controller. |

A same-tab checkpoint stores ceremony timing and launch identity only. It contains no camera frames or raw landmarks. Countdown/launch checkpoints older than five minutes require Operator review and Reset.

## Persistence and portability

- Database: IndexedDB `weblwk-ils`, schema version 1. The name and schema remain stable to preserve existing local data.
- Event export: `.weblwk` ZIP with format identifier `weblwk-ils`. The extension, bundle identifier, and current schema remain backward compatible.
- Assets are addressed by IDs and stored as Blobs. Display loads them from same-origin IndexedDB.
- Runtime assets are prepared with `pnpm assets:prepare`. The pinned MediaPipe model is downloaded during setup; WASM, font, and original SFX are copied/generated locally. There are no external runtime requests after preparation.

## Routes and local operation

- `/operator`: event control, configuration, calibration handoff, readiness, and diagnostics.
- `/display`: authoritative ceremony runtime and public output.
- `/operator/events`, `/operator/appearance`, `/operator/calibration`, `/operator/ceremony`, `/operator/diagnostics`, and `/operator/settings`: event and system configuration.
- `/runtime-poc/*`: historical hardware experiment, separate from the production channel and runtime.
- `pnpm build` creates the static app in `build/`; `pnpm start:local` serves it on `127.0.0.1:4173`.

## Privacy and security

- The project has no backend or cloud inference path.
- Do not persist or upload camera frames or recordings. The Operator preview frame is transient and same-origin.
- Diagnostic reports exclude camera frames and raw MediaPipe landmarks. They may contain derived hand/zone metrics; review an export before sharing it.
- Validate imported event assets, MIME, size, schema, and bundle paths. Unknown commands and stale sequence IDs are rejected.
- See `SECURITY.md` for vulnerability reporting and `THIRD_PARTY_NOTICES.md` for dependency and asset notices.

## Verification status

The maintainer reported that the migrated Display-owned Live Mode worked with a real webcam in fullscreen on one production setup on 2026-12-19. Automated tests pass, but they use fake camera/video and simulated visibility. Cross-browser, two-hand, external-monitor, long-soak, and commercial event readiness remain incomplete. Phase 6 was later completed and included in `0.2.0-alpha`; Phase 7 hardening and Phase 8 event readiness remain incomplete.

## Architecture decision records

See the [ADR index](README.md) and [ADR-0013](adr/0013-display-owned-runtime-evaluation.md) for runtime ownership, camera handoff, controller session behavior, and migration history.
