# Event Operation Guide

Ignite is in early development. Rehearse the full ceremony on the event equipment before inviting an audience. The maintainer has reported one successful real-webcam production fullscreen run; that result is not a guarantee for every browser, camera, or venue.

## Roles

- **Operator:** manages events, appearance, calibration, readiness, and remote ceremony commands.
- **Ceremony Display:** owns the Live Mode camera, tracking, activation, ceremony state, rendering, and media playback.
- **Participants:** use open-palm gestures in the configured activation zones.

Operator and Display must run in the same browser profile and origin. They can be separate windows and may use an external monitor.

## Equipment and browser

- A desktop computer and webcam; a second monitor is optional.
- Brave is the maintainer's primary manual test target. Chrome and Edge are compatibility targets that need broader validation.
- No universal minimum CPU, GPU, memory, or camera profile has been established.
- For building/serving from source, use Node.js 24 and pnpm 10.33.2.
- Camera permission must be granted to the Ceremony Display origin. `localhost` is a secure context in current desktop browsers.

## Prepare the application

From a network connection, prepare runtime assets and a production build:

```sh
pnpm install
pnpm assets:prepare
pnpm build
pnpm start:local
```

`pnpm assets:prepare` downloads the pinned MediaPipe model and copies local WASM, font, and generated sound assets. Once prepared, the static app runs locally without cloud camera processing or external runtime requests. Keep the prepared build and event bundle available on the event machine.

Open both pages in the same browser profile:

- Operator: `http://127.0.0.1:4173/operator`
- Display: `http://127.0.0.1:4173/display`

Do not use `file://`; same-origin communication and IndexedDB require an HTTP origin.

## Prepare an event

1. Select or create the event in Operator.
2. In Appearance, choose Signature, Corporate, or Energy. An optional palette preset provides a starting point; adjust event colors, event/organizer logos, and background for the event.
3. Use the Appearance preview selector to review Standby, Activation, Countdown, Launch, and Native Reveal. The preview uses simulated visuals, does not open a camera, and does not change ceremony state.
4. In Events, use a showcase preset to add an editable Signature, Corporate, or Energy example. It creates a separate event; existing events remain unchanged. Rehearse it in Demo Mode before using Live Mode.
5. Set event name, activation-zone count/position, hold duration, countdown, reveal content, audio, and rendering quality. Ceremony timing remains shared across themes.
6. If using a reveal video, configure it in Appearance and wait for the Display's readiness preflight. Check duration, resolution if available, fit (Cover or Contain), and volume. Use Test Playback to preview; it does not change ceremony state.
7. Resolve any warning before Arm. If the video cannot be prepared, remove/fix it to proceed with Native Reveal.
8. Export the event as a `.weblwk` bundle and store a backup. Import the bundle on the event machine before rehearsal. Existing bundle identifiers remain compatible.

Event branding stays configurable. Ignite does not force its wordmark, logo, headline, or colors onto an event.

## Camera, screens, and calibration

1. Place the webcam securely above or below the display and point it toward the participant area. Keep the full gesture area visible.
2. Avoid strong backlight, reflective surfaces, and clutter behind participants. Confirm hands are large enough in the camera preview.
3. Open the production Display. In Live Mode it requests the single runtime camera stream.
4. For calibration, use the Operator calibration view and follow the explicit camera handoff. Do not open another camera app or second Ignite display at the same time.
5. Save calibration for the active event, then return camera ownership to Display and verify that the zones align with the visible presentation.
6. Place the Display window on the intended monitor and test its fullscreen/audio unlock before the audience arrives.

## Rehearsal and readiness

- Run Demo Mode to learn the controls and rehearse timing. Demo Mode is simulated and is not evidence of physical camera tracking.
- Run at least one complete Live Mode ceremony with the real webcam.
- Verify camera, tracking, event configuration, calibration, reveal readiness, and audio in Operator before Arm.
- Test Cancel, Reset, and Emergency Stop with the event layout.
- Keep the Operator visible and accessible to staff. If remote control disconnects after commitment, countdown continues; local Display Emergency Stop is available with `Ctrl+Alt+Shift+E`.

## Live ceremony

1. Open Display and enter fullscreen on the intended screen.
2. Start Live Mode from Operator and wait for Display readiness.
3. Arm the ceremony only after event, camera, calibration, and reveal readiness are confirmed.
4. Ask participants to place open palms in the indicated zones and hold for the configured duration.
5. Once all required zones complete the hold, activation is committed and countdown starts. Participants may lower their hands; tracking loss does not cancel this committed countdown.
6. When countdown finishes, Native Reveal follows its configured launch sequence. If a video reveal is configured and valid, playback begins directly at time zero and takes over the Display without Native overlays or additional sound effects.
7. Video plays once and retains its final frame until Reset. Reset stops media, returns video to time zero, and restores the ready presentation.

Operator Cancel and Emergency Stop are explicit interventions. Emergency Stop immediately stops audio/video and moves the ceremony to a safe state.

## Recovery

- **Camera or inference fault before commitment:** the incomplete activation is disarmed. Check camera permissions and USB connection, then restart Live Mode/recalibrate as needed.
- **Operator reload/reconnect:** wait for the synchronized runtime snapshot before sending another command.
- **Display reload before commitment:** it returns unarmed; do not assume the camera or hold was restored.
- **Display reload after commitment:** the runtime attempts the documented same-tab checkpoint recovery. If checkpoint identity or elapsed time cannot be reconciled, Operator must resolve the warning and Reset before arming again.
- **Operator connection lost before commitment:** the incomplete activation is canceled under the safe recovery policy.
- **Operator connection lost after commitment:** countdown continues. Use the Display's local Emergency Stop shortcut if an immediate stop is necessary.
- **Video fails:** follow the Operator warning. The audience-facing Display does not show technical errors; Native Reveal is the safe fallback when video preflight/playback cannot proceed.

For exact protocol and recovery rules, see [ADR-0007](adr/0007-broadcastchannel-protocol.md), [ADR-0010](adr/0010-tick-gap-guard.md), and [ADR-0013](adr/0013-display-owned-runtime-evaluation.md).

## Privacy and operating limits

Camera inference runs locally. Ignite does not upload frames or raw landmarks to a cloud service. Diagnostic exports contain runtime counters and status rather than camera frames, but operators should still review exports before sharing.

Two-hand accuracy across varied participants, lighting and distances, broad Chrome/Edge compatibility, external-monitor behavior, and long fullscreen soak performance have not been fully validated. Follow the [manual acceptance runbook](MANUAL-ACCEPTANCE-PHASE-4-5.md) and record real hardware evidence separately from simulations.
