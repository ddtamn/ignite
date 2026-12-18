# Display-owned runtime PoC — manual webcam test

## Purpose and status

This isolated PoC tests whether real camera capture, MediaPipe hand tracking, two-zone activation, hold and ceremony timing continue when the **Display page itself owns the runtime and remains fullscreen**. It is a hardware experiment, not a production architecture migration.

- Maintainer's real-webcam fullscreen test of this PoC: **PASS**.
- Production `/display` Display-owned fullscreen retest: **PASS** on one maintainer-tested real-webcam setup.
- The exact pipeline stage/root cause of the earlier Operator-owned failure remains **NOT CONFIRMED**.
- Broader browser/hardware and commercial event readiness remain **PENDING**.
- This historical PoC procedure is separate from production validation. Automated/fake-camera results are not hardware evidence.

## Prepare the same-PC setup

1. Use Brave first, then repeat in Chrome and Edge. Record the exact browser and OS versions, GPU, webcam, monitor count and display topology.
2. Build and serve the app locally:

   ```powershell
   pnpm build
   pnpm start:local
   ```

3. Open `http://127.0.0.1:4173/runtime-poc/operator` in the Operator window.
4. Open `http://127.0.0.1:4173/runtime-poc/display` in a separate Display window. Keep both on the same browser profile and origin.
5. The PoC uses Web Locks to enforce one runtime owner and one Operator command controller. If another PoC Display or Operator already owns its lock, close that window before continuing. A duplicate Display must not start a camera or ceremony session.
6. Stop the production Operator camera first. The PoC starts one stream on Display; do not test by opening a second `getUserMedia` stream in production at the same time.
7. Allow webcam permission for the local origin. Put the webcam in its final event position and light the hands clearly.

## Live camera test

1. On the Display page, click **Mulai kamera di Display**. Allow camera permission if asked. Wait until the status shows `running`, track `live`, video advances increasing, Worker ready, and capture/inference rates above zero.
2. On the Operator PoC page, confirm it shows **Display terhubung**, runtime owner active, operator connected and the same stage counters. This reports counters only; the live preview stays on Display.
3. Put one open palm in each outlined zone. Confirm both palms get a marker, each zone changes state, valid-zone count reaches 2/2, and hold advances. Move one hand out and confirm hold resets according to its configured tracking/grace rules.
4. Select **Fullscreen** on Display. Do not keep Control Room in focus. Repeat hand entry and exit. Repeat with the Display windowed but focused, with Display covering the Operator, with Operator minimized, and with Operator visible but unfocused.
5. Test fullscreen on the same monitor and on an external monitor. Switch focus between windows repeatedly. Observe whether the Operator Web Lock remains active while its window loses focus or is covered.
6. From Operator, send **Arm** while Display remains fullscreen. Confirm an ACK and state `TRACKING`. Keep two hands in both zones until the default configured hold completes. When `COUNTDOWN` begins, release both hands. Countdown must reach one launch and reveal without another hand sample.
7. Test **Cancel countdown** and **Emergency Stop** as separate explicit commands while Display remains fullscreen. Confirm the ACK reports the resulting state. The Display page also provides a local Emergency Stop fallback for the disconnected-controller experiment.
8. Reset and repeat at least three times. Verify a single launch per hold and no launch before all required zones complete hold.

## Demo comparison

1. Ensure ceremony is back to `READY`. Click **Start Demo** in Operator. The Display must identify Demo as simulated and show that no camera stream is active.
2. Enter fullscreen and run the same Arm/countdown/release/focus-switch sequence. Synthetic hands should exercise zone/hold behavior; this is simulated-only evidence.
3. Compare the Live and Demo exports. Demo continuing while Live capture/inference stops narrows the production issue toward the camera path. Demo failing at the same ceremony/snapshot/render stage points later in the shared pipeline. Neither result alone identifies root cause.

## Operator and Display lifecycle

1. With Display fullscreen and the Operator visible but unfocused, confirm `operatorConnected` remains true. Focus loss alone must not release the Operator Web Lock or disarm.
2. Close/reload the Operator window before hold completion. After the three-second lock-loss grace, PoC should stop the provider and return the precommit ceremony to `READY`. Reopen Operator, wait for its lock and Display connection, then explicitly restart and Arm.
3. Start again, complete hold, and close Operator after commitment. Camera tracking may stop, but the approved countdown must continue automatically. If a manual intervention is needed, use **Emergency Stop lokal** on the Display. Reopen Operator and confirm it receives current state rather than creating a second ceremony controller.
4. Open a second Display PoC window. It must fail to acquire the runtime lock, not start another stream, and not change the first Display's state.
5. Reload the owning Display in `READY`, precommit `HOLDING`, `COUNTDOWN`, and `REVEALED` as separate observations. The PoC does not auto-arm a reloaded session. Record the result; countdown recovery across Display reload is an open architecture decision and must not be reported as passed based on a reload-free run.

## Export the recorder

1. While both pages are open, click **Export Display recorder (.json)** in Operator. The display sends the recorder over its dedicated same-origin PoC channel.
2. If fullscreen hides Operator, return to Operator immediately after the observation and export within 10 seconds, before the bounded event buffer rolls over.
3. Keep the JSON with the hardware/browser notes. It contains timestamps, counters, lifecycle state, monotonic gaps and safe error reasons only. `cameraFramesIncluded`, `handLandmarksIncluded`, and `handPositionsIncluded` must all be `false`.
4. Do not attach screenshots or camera recordings to this diagnostic unless separately requested. The page preview is transient and is not written to storage.

### Read the stage sequence

| Stage | What its counter means |
|---|---|
| `video-frame` | Display video callback observed; `videoTimeAdvances` and `currentTime` show whether the media clock moved between samples. |
| `capture-request` | Provider began capture work from a callback. |
| `worker-frame-posted` | Main page successfully called `postMessage` with a frame bitmap. |
| `worker-frame-received` | MediaPipe Worker acknowledged receipt before inference. |
| `worker-result` | Worker returned an inference result. |
| `tracking` / `frame-rejected` | Existing tracking pipeline accepted or rejected the result; rejection reason is recorded without landmarks. |
| `activation` | Zone/hold state was evaluated. |
| `ceremony-tick` | Display-owned CeremonySession tick ran. |
| `snapshot-send` | Display published a state/diagnostic snapshot. Operator's received status count shows channel delivery. |
| `display-raf` | PoC Display page rAF callback. It shows whether the fullscreen page's animation callback continues; it is not a guarantee of physical monitor presentation or a production renderer benchmark. |

Interpret missing stage counters from the top down. A successful worker post without a worker receipt points at message delivery/worker lifecycle; worker receipt without a result points at inference; results without tracking point at postprocessing/stale guards; accepted tracking without activation/ticks points at runtime scheduling; snapshots without `display-raf` updates point at receive/page-render scheduling. Record maximum gaps as well as rates. In production, `display-render` counts actual `ThemeStage` canvas render calls; do not equate the PoC's page rAF with that renderer or with monitor scan-out.

## Report results separately

Keep separate labels for:

- **Automated:** code-level unit/integration/E2E or type/build checks. These cannot prove OS window occlusion or real camera continuity.
- **Simulated:** Demo provider or fake camera. Useful for the shared ceremony/channel/render path, never a real camera result.
- **Real hardware:** physical webcam, actual Brave/Chrome/Edge windows, actual Fullscreen API, real monitor topology and a saved PoC recorder. Only this category can pass the hardware PoC gate.

This PoC procedure is historical and does not replace the production runbook. The primary production fullscreen retest has passed on one setup; the wider compatibility matrix remains open. Do not commit raw diagnostic exports. Summarize sanitized results in a hardware report, clearly separating PoC, production, simulated, and automated evidence. See [the investigation report](investigations/2026-12-18-fullscreen-runtime-investigation.md), the production [manual acceptance runbook](MANUAL-ACCEPTANCE-PHASE-4-5.md), and [ADR-0013](adr/0013-display-owned-runtime-evaluation.md).
