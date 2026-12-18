# ADR-0010 — Tick gaps, visibility and the hold commitment

- Status: **Commitment/tick-gap semantics remain implemented; live runtime ownership is superseded by ADR-0013**
- Date: 2026-12-18
- Architecture ownership follow-up: [ADR-0013](0013-display-owned-runtime-evaluation.md)

## Context

Manual retesting of the earlier Operator-owned Phase 4–5 runtime reported that live interaction stopped when Ceremony Display entered fullscreen on the same PC. A dedicated Worker scheduler did not resolve the failure. The failed session had no exported recorder, so its exact root cause remains unconfirmed. The owner later tested the Display-owned PoC with a real webcam in fullscreen, approved the production migration under ADR-0013, and reported that production Display-owned Live Mode passed a real-webcam fullscreen retest on one setup.

The source audit that identified the covered Operator capture path applies to the historical architecture only. The current live provider, frame capture, ActivationEngine, CeremonyEngine, and tick now run in `/display`; the original fullscreen failure is still **not assigned to a specific stopped pipeline stage**. See `docs/investigations/2026-12-18-fullscreen-runtime-investigation.md` for historical evidence and hypotheses.

## Approved product behavior

The owner explicitly clarified that hold completion is the commitment point. This is product behavior, not a fullscreen workaround.

1. Before commitment, all required activation zones must satisfy the configured hold duration. Tracking grace applies. Invalid activation or stale frames cannot add hold progress; a hold/tick gap before completion resets incomplete hold.
2. Automatic and Assisted tracked modes enter commitment when every required zone completes hold. `holdComplete` latches and countdown begins immediately when enabled. With countdown disabled, launch begins directly from that same commitment.
3. Manual mode remains independent: the operator explicitly starts countdown or launches while ARMED.
4. After commitment, hand release/loss, camera fault, tracking fault and tick gaps do not cancel countdown. Remaining time is recomputed from the monotonic countdown anchor; launch creates only one `launchId`.
5. Explicit operator Cancel and Emergency Stop remain available. Assisted allows an operator to Trigger Launch early during COUNTDOWN.
6. At COUNTDOWN the display hides all hand, zone, scanning, hold-progress and tracking instructions. The number becomes the focal point with a smooth transition to cinematic Launch and configured Reveal.

## Tick decision

- Business logic does not use rAF. The current Display runtime uses a 50 ms main-thread interval and monotonic `performance.now()`; the MediaPipe Worker is reserved for inference. A browser may still throttle hidden pages/workers.
- Before commitment, a gap greater than 1,000 ms resets incomplete hold. Stale frame protection is retained.
- After commitment, a gap greater than 1,000 ms does not cancel the countdown or launch. The next tick computes state from monotonic elapsed time.
- Focus/visibility changes are diagnostic and do not directly change ceremony state.

## Consequences and limits

- These guards preserve the approved commitment semantics and prevent a stale frame or tick delay from crediting an incomplete hold.
- They do not guarantee that a hidden page or Worker is exempt from browser lifecycle policy. The production Display-owned fullscreen retest has passed on the maintainer's setup; broader browser, monitor, and long-duration hardware validation remains pending.
- ADR-0013 moves runtime ownership to Display; this ADR continues to define commitment, stale-frame, and tick-gap safety semantics.
- Browser flags, background-throttling workarounds, backend migration and desktop wrappers are not production solutions approved by this ADR.
