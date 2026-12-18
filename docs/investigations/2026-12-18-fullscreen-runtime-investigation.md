# Fullscreen Interaction Investigation

## Current status

- Original Operator-owned fullscreen failure: **REPRODUCED by the maintainer**.
- Exact pipeline stage/root cause of that historical failure: **NOT CONFIRMED**.
- Display-owned PoC with a real webcam in fullscreen: **PASS**, maintainer-reported.
- Migrated production Display-owned runtime with a real webcam in fullscreen: **PASS**, maintainer-reported on one setup.
- Broader browser/hardware acceptance and commercial event readiness: **PENDING**.
- Production architecture: Display-owned runtime, accepted and implemented in [ADR-0013](../adr/0013-display-owned-runtime-evaluation.md).

The production migration removes the Operator document from the live capture and ceremony path and has passed the maintainer's primary retest. It does not prove which API or stage first stopped in the old architecture.

## Historical investigation findings

The original failed Phase 4–5 session had no diagnostic export. Static source inspection of that architecture found:

| Pipeline stage | Historical Operator-owned path | Evidence limit |
|---|---|---|
| Camera stream | Operator requested a `getUserMedia` stream. No intentional blur/visibility stop existed. | Source intent did not prove the camera track stayed live during failure. |
| Frame capture | Hidden video used `requestVideoFrameCallback` with a `requestAnimationFrame` fallback; `ImageBitmap` creation ran in Operator. | Capture lived in a potentially covered page; this was an exposure, not proof of throttling. |
| Inference | Operator posted bitmaps to MediaPipe Worker and received results. | No run export separated post, Worker receipt, inference, and return in the failed session. |
| Tracking and activation | `CeremonySession` applied source, generation, ordering, and staleness guards before activation. | The exact distinction between no input and rejected input was unavailable. |
| Ceremony tick | A Worker emitted 50 ms tick signals, but the FSM still executed on the Operator main thread. | A Worker timer did not move business logic or make message delivery immune to lifecycle policy. |
| Snapshot communication | Operator sent snapshots; Display validated session/sequence. | Earlier diagnostic heartbeat inference could overstate actual receipt. |
| Rendering | Display's `ThemeStage` rendered with its own animation loop. | A separate route animation counter did not prove the canvas renderer drew. |
| Visibility and authority | Focus/visibility/fullscreen and Operator lock were tracked. | Source showed no explicit fullscreen lock revocation, but the failed session was not instrumented. |

### Root-cause assessment

The old capture path being attached to the covered Operator page was the best-supported architectural risk. The exact root cause remains **unresolved** among camera track changes, video-frame callback scheduling, frame capture/transfer, inference, stale-frame rejection, activation/tick delivery, snapshot communication, Display reception, and rendering. Fullscreen API activation, simple occlusion, minimize, and monitor topology were not separated in the original run.

Demo Mode fullscreen can help isolate shared ceremony/communication/rendering from camera/inference, but a simulated success does not prove real camera behavior.

## Diagnostic recorder

The Operator Diagnostics recorder exports timing and counters without camera frames, raw landmarks, or palm coordinates. It records monotonic/wall timestamps, stage gaps, focus/visibility/fullscreen, stream/track state, video-time advancement, capture requests, Worker receipt/inference, stale drops, accepted/rejected tracking, activation, ceremony ticks, commands/snapshots, Display receive state, and calls to the actual canvas renderer.

The buffer is bounded in memory. Export after returning to Operator. A browser process crash can lose unexported data.

## Reproduction matrix

Use Brave first, then Chrome and Edge. Record exact browser/OS, CPU/GPU/RAM, webcam/resolution, monitor layout, mode, and whether a result used a real camera or simulation. Each case should have its own session.

| ID | Operator condition | Display condition | Mode | Evidence sought |
|---|---|---|---|---|
| M-01 | Active and focused | Windowed, visible | Live | Baseline across camera → capture → inference → tracking → activation → ceremony → snapshot → render |
| M-02 | Focus switches | Windowed and focused | Live | Separate focus change from visibility |
| M-03 | Covered by Display | Windowed, topmost | Live | Separate OS occlusion from Fullscreen API |
| M-04 | Covered by Display | Fullscreen, same monitor | Live | Original reported failure case |
| M-05 | Background on primary | Fullscreen on external monitor | Live | Monitor topology |
| M-06 | Minimized | Display windowed | Live | Minimize lifecycle |
| M-07 | Visible but unfocused | Display windowed | Live | Focus without loss of visibility |
| M-08 | Covered/minimized | Fullscreen | Demo | Ceremony, communication, and rendering without real camera |
| M-09 | Covered/minimized | Fullscreen | Live | Compare with M-08 to isolate camera/inference |
| M-10 | Operator remote control | Display fullscreen | Demo | Production simulated path |
| M-11 | Operator remote control | Display fullscreen | Live | Production real-webcam path |

For each Live case, watch whether the camera track remains live and video time advances, then compare capture, Worker receipt/result, tracking acceptance, activation, ticks, snapshot send/receive, and actual render counters. During a hold, verify entry/exit behavior and configured tracking grace. After commitment, release hands and verify countdown reaches one launch. Test Cancel, Emergency Stop, Reset, and repeat.

The maintainer has reported M-11 as passing for the production runtime on the tested setup. The other matrix rows do not become PASS by inference; record each result when tested. Display PoC results and production results should also be labeled separately.

## Interpreting the recorder

- Video time advances but capture counters do not: inspect callback/capture scheduling.
- Capture/post advances but Worker receipt does not: inspect transfer and Worker lifecycle.
- Worker receipt continues but inference results stop: inspect MediaPipe execution/errors.
- Results continue but tracking rejects them: inspect stale/source/generation rejection reason.
- Tracking/activation continue but ticks stop: inspect the Display ceremony scheduler.
- Snapshot send continues but Display receive age/counters stop: inspect channel/session handling.
- Display accepts snapshots but actual renderer calls stop: inspect ThemeStage/renderer lifecycle.
- Renderer calls continue: this still does not prove physical monitor scan-out or visual quality.

These signatures narrow investigation; they do not alone prove a browser defect.

## Architecture outcome

Option B from ADR-0013 is implemented in production `/display`. The Display now owns camera, frame capture, MediaPipe inference calls, tracking, activation, CeremonyEngine/ticks, rendering, and audio/video. Operator remains the remote configuration, monitoring, and command surface. One runtime lock and command/snapshot dedupe preserve a single authority. Calibration uses an exclusive camera handoff; Demo Mode never opens the webcam.

The maintainer's real-webcam production fullscreen PASS is evidence for the tested setup, not full hardware certification. Long-duration fullscreen, external-monitor layouts, other browsers, varied cameras, and commercial operation remain validation work.
