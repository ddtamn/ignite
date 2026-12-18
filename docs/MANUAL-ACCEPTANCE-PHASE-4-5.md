# Manual Acceptance Runbook — Display-Owned Runtime

## Current status

The maintainer reports that production Live Mode interacted with a real webcam while the Ceremony Display was fullscreen. That focused production retest is **PASS**. The wider compatibility matrix and long-duration soak tests remain **PENDING**; automated or simulated tests do not replace those checks.

## 1. Prepare a local production build

From the repository root, prepare dependencies and runtime assets, then build:

```sh
pnpm install
pnpm assets:prepare
pnpm build
pnpm start:local
```

Use the same browser profile and origin for both pages:

- Operator: `http://127.0.0.1:4173/operator`
- Display: `http://127.0.0.1:4173/display`

Allow camera access in the Display window. Calibration uses an exclusive camera handoff; do not start another camera stream while Display Live Mode owns the webcam.

## 2. Default event and setup

Fresh local storage is seeded with the editable **Ignite Demo** event. Existing browser profiles and imported events are preserved. The default event ID and `.weblwk` bundle identifiers remain stable for compatibility.

Before a Live test:

1. Select the intended event and review its activation zones, hold duration, countdown, and reveal settings in Operator.
2. Calibrate the camera and activation zones; save the calibration for the active event.
3. Open the production Display and use its explicit unlock control to enable fullscreen/audio as required by the browser.
4. Start Live Mode from Operator. Confirm Display reports the camera and tracking pipeline ready before Arm.
5. If a reveal video is configured, wait for Display preflight. A failed or unready video must be reported in Operator; resolve it or remove it to use Native Reveal.

## 3. Manual acceptance checklist

### Runtime ownership and fullscreen

- [ ] Operator active, Display windowed: Live tracking and remote commands work.
- [ ] Display windowed and focused: tracking continues.
- [ ] Display covers Operator on the same monitor: tracking and ceremony continue.
- [ ] Display fullscreen on the same monitor: tracking and ceremony continue.
- [ ] Display fullscreen on an external monitor: tracking and ceremony continue.
- [ ] Operator visible but unfocused: tracking and ceremony continue.
- [ ] Operator minimized: observe and record browser/OS behavior.
- [ ] Repeated focus switching does not create a second runtime or camera stream.
- [ ] A duplicate Display cannot acquire runtime ownership.
- [ ] Operator reload/reconnect receives current state without duplicating launch.

### Tracking and ceremony safety

- [ ] Live camera frame and hand feedback continue in fullscreen.
- [ ] Each required zone responds as a hand enters and leaves.
- [ ] Stale results do not add hold progress.
- [ ] Before commitment, tracking loss follows the configured grace period and invalidates incomplete hold as configured.
- [ ] Completing the configured hold locks activation and starts countdown.
- [ ] After commitment, lowering hands, camera loss, and a tick gap do not cancel countdown.
- [ ] Countdown contains no hand icons, zones, scanning, or hold feedback.
- [ ] Countdown reaches exactly one launch/reveal. Operator Cancel and Emergency Stop remain usable.
- [ ] Reset returns the system to a repeatable ready state.

### Reveal

- [ ] With no reveal video, Native Reveal behaves as configured.
- [ ] With a valid reveal video, countdown completion starts that video directly at time zero. No Native Launch scene or extra overlay appears.
- [ ] The video preserves aspect ratio using the selected Cover or Contain fit, hides controls, plays once, and holds its final frame.
- [ ] Video audio follows the operator's audio enable and volume settings without duplicate playback.
- [ ] Reset and Emergency Stop stop video/audio and return playback to time zero.
- [ ] Invalid or unready video produces a clear Operator warning and a safe Native Reveal fallback.
- [ ] Display reload/reconnect does not replay a completed video from the beginning.

### Portability and dashboard

- [ ] Export an event as `.weblwk`, import it into another local browser profile, and verify assets and reveal settings.
- [ ] Once runtime assets have been prepared, test offline operation.
- [ ] Verify Light/Dark header control follows system preference until explicitly selected; explicit Light or Dark survives reload.
- [ ] Test Playback in Appearance does not alter authoritative ceremony state.

## 4. Diagnostic export

After a reproduction, return to Operator Diagnostics and export the fullscreen recorder. Compare stage timestamps/counters, camera track state, video time, capture/inference, tracking, activation, ceremony ticks, command/snapshot synchronization, and Display rendering. The recorder must not contain camera frames, landmarks, or palm coordinates. Review diagnostic exports before sharing.

## 5. Browser and hardware matrix

Prioritize Brave, then repeat on Chrome and Edge. Record exact browser/OS versions, CPU/GPU/RAM, webcam model and resolution, monitor topology, Live or Demo mode, fullscreen/window state, and whether each result used real hardware or simulation.

The maintainer-reported production test confirms one real-webcam fullscreen setup. It does not establish external-monitor compatibility, all focus/minimize cases, two-hand accuracy across conditions, or long-duration event readiness.
