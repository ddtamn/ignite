# Hand Tracking

## Scope and status

Ignite uses a local webcam and MediaPipe Hand Landmarker to translate open-palm positions into activation-zone input. Tracking is not identity recognition. The system keeps camera pixels, landmarks, and palm positions in the local browser runtime.

The production runtime is owned by `/display`. The maintainer has reported a successful real-webcam Live Mode test while the production Display was fullscreen. This is one hardware result, not a full camera, browser, or event-readiness certification. See [the fullscreen investigation](investigations/2026-12-18-fullscreen-runtime-investigation.md) and [ADR-0013](adr/0013-display-owned-runtime-evaluation.md).

## Runtime pipeline

```mermaid
flowchart LR
  Camera[Camera stream] --> Capture[Video frame scheduling]
  Capture --> Bitmap[ImageBitmap]
  Bitmap --> Worker[MediaPipe worker]
  Worker --> Result[Timestamped landmarks]
  Result --> Guard[Source, generation, order, and age guards]
  Guard --> Tracking[Hand continuity and quality]
  Tracking --> Zones[Activation zones and hold]
  Zones --> Ceremony[Ceremony state machine]
  Ceremony --> Snapshot[Display snapshot and rendering]
```

The Display requests one camera stream for Live Mode. It schedules frames from the video element with `requestVideoFrameCallback` where available and a rendering-frame fallback otherwise. A transferred `ImageBitmap` is processed by the existing MediaPipe worker; results return with frame timing and generation information. The worker performs inference only: activation and ceremony decisions stay in the single Display runtime.

Demo Mode uses a simulated tracking provider and must always be reported separately from camera tests. Calibration temporarily hands camera ownership to the Operator view after the Display provider has stopped. There must not be two simultaneous production camera streams or inference pipelines.

## Coordinate mapping and palm center

Landmarks are normalized relative to the captured frame and mapped through the active calibration profile into Display coordinates. The activation input uses the palm center derived from the palm landmarks, rather than a fingertip, so small finger motion does not move the activation point as much.

Calibration is tied to the selected event and Display geometry. A calibration change must be acknowledged by the Display before it is used. The Operator preview is a transient low-resolution view from the Display-owned camera when available; it does not open a second tracking pipeline.

## Gesture and hand continuity

An activation candidate must pass the configured open-palm and tracking-quality checks. A hand that is closed, pointing, too unstable, too short-lived, or outside an activation zone cannot advance hold progress. Handedness is used as a matching hint, not as biometric identity.

The pipeline keeps temporary continuity across adjacent frames so that a hand does not jump zones or swap assignments solely because detection order changed. If continuity cannot be established, the result is treated as invalid under the configured tracking-loss grace behavior.

## Stale-frame protection

Every result is checked against its source, camera generation, sequence/timestamp order, and age before it reaches ActivationEngine. Results from a stopped or restarted camera generation, duplicate or out-of-order results, and stale results are rejected. Rejected frames never increase hold progress.

Frame submission is bounded so slow inference cannot create an unbounded queue of old images. Reset, disarm, camera restart, source change, and mode change clear the appropriate tracking state. The implementation and guards are covered by tracking and activation tests.

## Hold, tracking loss, and commitment

Before commitment, each required activation zone must satisfy its tracking and open-palm requirements for the operator-configured hold duration. A temporary tracking loss follows the configured grace period. Invalid activation, stale input, or a tick gap cannot add hold time and may reset an incomplete hold according to the existing safety rules.

Commitment occurs only after all required zones complete the configured hold. At that point the activation locks and countdown begins automatically. Participants may lower their hands after commitment; tracking loss, a camera fault, and a tick gap do not cancel the committed countdown. Monotonic elapsed time controls countdown and the ceremony emits at most one launch. Operator Cancel and Emergency Stop remain available.

During countdown, the Display removes hand icons, zones, scanning, and hold feedback so the countdown is the focal point. This is an approved product behavior, documented in [ADR-0010](adr/0010-tick-gap-guard.md).

## Scheduling and lifecycle

Business timing does not depend on an Operator animation frame loop. The Display owns the camera capture path, MediaPipe calls, activation, ceremony ticks, and state. Browser scheduling policy can still affect any document or worker, so a worker is not treated as exempt from throttling.

The Display runtime uses a Web Lock when supported and a fail-closed channel fallback to prevent duplicate live owners. A second Display cannot start another camera provider or CeremonyEngine. Operator reload/reconnect obtains a synchronized snapshot before commands resume. Before commitment, loss of the authorized Operator session follows the safe disarm policy; after commitment, countdown continues. A local Display Emergency Stop remains available if remote control is disconnected.

## Validation and privacy

- Unit and integration tests verify timestamp/order/stale guards, continuity, zone matching, hold, and commitment behavior.
- Playwright uses a browser fake camera and generated video. These are simulated tests, not hardware proof.
- The maintainer's production fullscreen Live Mode webcam test is reported as PASS on the tested setup. Broader Brave/Chrome/Edge, external-monitor, long-duration, and multi-camera validation remain open.
- Diagnostic exports record timing, counters, status, and errors. They must not include frame pixels, raw landmarks, or palm positions.
- Runtime assets are prepared locally. Once prepared, camera inference does not require cloud processing or external runtime requests.

See [Architecture](ARCHITECTURE.md), [Testing Strategy](TESTING-STRATEGY.md), and [the event operation guide](EVENT-OPERATION-GUIDE.md) for the current ownership and operating procedures.
