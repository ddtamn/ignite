# ADR-0013: Display-Owned Production Runtime

- Status: **Accepted and implemented**
- Date: 2026-12-18
- Production fullscreen validation: **PASS** on the maintainer-tested real-webcam setup, reported 2026-12-19
- Broader hardware/event readiness: **PENDING**
- Related: ADR-0001, ADR-0003, ADR-0007, ADR-0010, ADR-0011

## Later project status

Phase 6 themes, customization, and showcase presets are included in `0.2.0-alpha`. They remain presentation and Operator configuration work on top of the Display-owned runtime and do not change this ADR's runtime ownership decision. Phase 7 hardening is authorized separately and does not change this ADR unless new evidence requires a material architecture decision.

## Decision

Production `/display` owns the single live runtime. `/operator` remains the configuration, monitoring, and remote-command surface. The maintainer approved Option B after testing the Display-owned PoC with a real webcam in fullscreen, then manually tested the migrated production runtime with a real webcam in fullscreen and reported that interaction worked.

When this ADR was accepted, Phase 6–8 remained paused. Phase 6 was later completed and released separately; Phase 7 hardening is also authorized separately. This decision does not approve a backend, desktop wrapper, second ceremony controller, or general production-readiness claim.

## Observed problem and evidence

During Phase 4–5 manual testing, Live Mode worked in Control Room and stopped responding when Ceremony Display entered fullscreen on the same PC. A Worker-based tick scheduler did not resolve the failure. Automated and simulated tests passed, but that hardware scenario failed.

The original session did not produce a diagnostic export. The exact first pipeline stage that stopped is therefore **not confirmed**. Static source inspection showed that the old Operator-owned camera callback and frame capture lived in the page that could be covered, while its tick Worker only scheduled messages and the ceremony still ran on the Operator main thread. That was a confirmed architectural exposure, not proof that background throttling caused the observed failure.

The Display-owned PoC passed the maintainer's real-webcam fullscreen test. After Option B was implemented on production `/display`, the maintainer reported a successful real-webcam fullscreen test there as well. This validates the primary scenario on one setup; it does not identify the original browser/API failure or establish all monitor/browser combinations.

## Alternatives considered

| Option | Assessment | Decision |
|---|---|---|
| A. Operator-owned live runtime | The reported fullscreen failure occurred with this ownership. Camera callbacks, capture, and ceremony execution remained in the potentially covered Operator document. The specific failure stage was unknown. | Replaced for production Live Mode. |
| B. Display-owned live runtime | Places camera, inference calls, tracking, activation, ceremony scheduling, rendering, and media playback in the foreground public Display page. Reuses the existing engines and passed both PoC and production fullscreen manual tests on the maintainer's setup. | Accepted and implemented. |
| C. Independent runtime | Shared Worker/native execution would add lifecycle and compatibility complexity without evidence that the tested Display-owned solution is insufficient. | Deferred. No backend, Electron, or Tauri migration. |

## Runtime and camera ownership

- One Display runtime owns one camera stream, provider, TrackingPipeline, ActivationEngine, CeremonyEngine, scheduler, renderer, and audio/video playback.
- A Display Web Lock with a fail-closed fallback prevents a duplicate Display from starting a second runtime.
- Operator remains the remote controller and stores event, appearance, calibration, and asset configuration. Commands are validated and acknowledged over the existing versioned BroadcastChannel protocol.
- Display sends authoritative state and monotonically sequenced snapshots. Session, configuration revision, snapshot sequence, command sequence, command ID, and launch ID checks prevent stale state or duplicate execution.
- Demo Mode uses the simulated provider and does not call `getUserMedia`.
- Camera preview is transient and sourced from the Display-owned stream when requested. Calibration uses an explicit exclusive handoff: Display stops and acknowledges release before Operator opens its calibration stream.
- Display reload before commitment starts safely unarmed. A valid same-tab commitment checkpoint may restore an already committed ceremony; invalid or expired recovery blocks Arm pending Operator review and Reset.
- Operator reload obtains current Display state before resuming controls. Before commitment, a new controller session cancels incomplete activation. After commitment, countdown continues.
- If remote Operator connection is lost before commitment, Display safely cancels incomplete activation. After commitment, it continues from monotonic elapsed time. A local Display Emergency Stop remains available.

## Approved ceremony semantics

The commitment point is reached when every required activation zone completes its configured hold.

- Before commitment, tracking requirements, stale-frame protection, configured tracking-loss grace, and incomplete-hold/tick-gap guards remain in force.
- At commitment, activation locks and countdown starts automatically in the applicable tracked modes.
- After commitment, participants may release their hands. Tracking loss, camera fault, and tick gap do not cancel countdown. Monotonic elapsed time and launch-ID deduplication ensure at most one launch.
- Operator Cancel and Emergency Stop remain explicit interventions.
- Countdown hides hand icons, activation zones, scanning, and hold indicators.
- When a valid reveal video is configured, countdown completion transitions directly to Video Reveal at timestamp 0 without Native Launch visuals or launch sound. Native Reveal keeps its existing launch sequence when no valid video is configured.

These are approved product semantics, not a workaround for fullscreen behavior. See [ADR-0010](0010-tick-gap-guard.md) and the [Product Requirements](../PRD.md).

## Command and snapshot synchronization

Operator commands carry protocol version, controller/runtime session, monotonically increasing sequence, idempotency key, expected state, and configuration revision. Display is the only executor and returns an acknowledgement. Duplicate command IDs return the cached result. Emergency Stop has priority over ordinary queued commands.

Snapshots identify the runtime session, increasing sequence, configuration revision, ceremony state, and launch identity. Operator ignores snapshots from an older session or sequence and synchronizes from a full snapshot after reconnect. BroadcastChannel is same-origin and same-profile; Ignite does not provide cross-device control.

## Performance, compatibility, and privacy

Display ownership removes the Operator document from the live capture and ceremony path. It does not make browser pages or workers exempt from lifecycle policy. The foreground Display now shares resources among camera capture, MediaPipe inference, canvas rendering, and media playback.

The maintainer's primary browser is Brave. Chrome, Edge, external-monitor topologies, long-duration fullscreen operation, varied cameras/lighting, and broad two-hand accuracy still need additional validation. A successful simulated visibility test is not hardware evidence. Browser flags are not an approved production dependency.

Frames and raw landmarks stay local. They are not sent through BroadcastChannel or stored in diagnostic exports. Only transient low-resolution preview and validated state/metrics cross the same-origin channel. No backend or cloud inference is involved.

## Migration record

Production `/display` reuses the existing MediaPipe provider, tracking pipeline, ActivationEngine, CeremonyEngine, ceremony scheduler, renderer, audio/video components, IndexedDB assets, and event formats. No duplicate production engine or camera stream was added.

The migration preserves `.weblwk` imports/exports and existing IndexedDB/channel identifiers for compatibility. It includes camera handoff, duplicate-owner protection, remote commands and acknowledgements, reconnect synchronization, committed countdown recovery, video playback dedupe, Reset, and Emergency Stop.

Automated migration verification passed before the maintainer's hardware test: 19 Vitest files / 179 tests, 25 Chromium Playwright E2E tests, type check with zero errors and warnings, lint (with an existing Biome deprecation info), and production build. Subsequent Video Reveal regression changes passed the full 181-test Vitest suite and targeted video E2E scenarios. The final alpha-preparation verification is recorded separately in the delivery report and CI workflow.

## Risks and follow-up

- The original pipeline break remains unidentified because the failed Operator-owned run has no stage-level export.
- One production fullscreen webcam setup passed; broader Brave/Chrome/Edge, external-monitor, minimize/occlusion, and long-soak runs remain outstanding.
- Recovery and command reliability depend on same-origin BroadcastChannel, local storage, Web Locks where supported, and the tested browser lifecycle.
- MediaPipe inference and rendering now share Display resources; benchmark CPU/GPU/memory and thermals on additional hardware.
- License/copyright review and the full community publication gate are tracked separately from architecture acceptance.

## Outcome

Option B is accepted and implemented. The primary production fullscreen webcam retest is **PASS** based on the maintainer's report. This ADR records runtime ownership; it does not certify full hardware compatibility or commercial event readiness. Phase 6 and Phase 7 were authorized separately.
