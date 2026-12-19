# Ignite Product Requirements

- Product name: Ignite
- Visual brand: ignite.
- Version: 0.1.0-alpha
- Tagline: Every launch begins with a gesture.
- Attribution: An open-source experiment by weblwk.
- Status: Early Development / Alpha. Phases 0–5 are in the published `0.1.0-alpha`; Phase 6 is implemented on the review branch. Phases 7–8 remain in the roadmap.

## Product overview

Ignite turns ordinary displays into touchless launch-ceremony experiences. Participants hold open palms in calibrated zones in front of a webcam. A regular monitor or external display shows the ceremony; no touchscreen is required.

The Operator Dashboard configures events and sends remote commands. The Ceremony Display owns the live camera, tracking, activation, ceremony state, scheduler, rendering, audio, and video playback. Camera inference runs locally in the browser. Ignite has no backend service or cloud camera processing.

## Goals

- Let event operators prepare and run ceremonies without changing source code.
- Detect one or more hands in real time and map them to separate activation zones.
- Prevent stale frames, invalid gestures, tracking loss before commitment, and duplicate launch from advancing the ceremony.
- Keep one authoritative runtime while the Display is fullscreen, even when the Operator window is unfocused or covered.
- Support local events and media that can move between browser profiles through a `.weblwk` bundle.

## Non-goals

- Touchscreen input, face recognition, identity recognition, or biometric identification.
- Determining whether two hands belong to two different people.
- Cross-device control, cloud inference, network backends, or desktop wrappers.
- Claiming universal hardware compatibility or commercial event readiness from simulation or one benchmark.

## Roles and architecture

| Role/page | Responsibility |
|---|---|
| Operator Dashboard (`/operator`) | Events, appearance, assets, calibration, ceremony settings, readiness, diagnostics, remote commands, and monitoring. |
| Ceremony Display (`/display`) | Sole live camera stream, frame capture, MediaPipe inference, tracking, ActivationEngine, CeremonyEngine, tick scheduling, rendering, audio, and video playback. |
| Stage assistant / MC | Guide participants and follow the run-of-show. The MC does not control ceremony state unless the operator explicitly uses Assisted Mode. |

Display acquires an exclusive runtime lock before creating a provider or ceremony engine. A duplicate Display must fail closed. Operator uses a separate single-controller lock and communicates through the versioned same-origin BroadcastChannel protocol. Display is the sole state authority.

## Event configuration

An event can configure its name, subtitle, organizer, colors, typography preset, logos, background, theme, sound cues, activation mode, zone count, hold/grace/countdown timing, launch duration, rendering quality, and reveal media. User-configured branding remains editable and is not overwritten by Ignite's application brand.

Events and media are stored in browser IndexedDB. The existing `.weblwk` archive extension, `weblwk-ils` bundle identifier, and schema stay compatible with prior exports.

Uploaded assets are validated by size, MIME, and file content. The current application limits are documented in the Appearance UI and operation guide; video duration and resolution are not hard-coded limits when the browser can decode the media.

## Built-in themes and showcase presets

Appearance offers three presentation themes. Each theme uses the same Display-owned ceremony state, tracking snapshots, activation rules, commitment point, and reveal selection:

- **Signature:** dark monochrome, restrained particles, hand rings, and a cinematic launch.
- **Corporate:** formal geometric framing, clear event typography, and editable light or dark brand colors.
- **Energy:** controlled particle flow and waves that react to valid zone activity and converge during launch.

Operators can choose a theme, apply a color preset, then adjust event colors, logos, background, effect intensity, and rendering quality. A simulated preview can show Standby, Activation, Countdown, Launch, and Native Reveal without opening a camera or changing CeremonyEngine state.

Three fictional showcase presets are available from Events: Ignite — Signature Showcase, Corporate Launch Demo, and Energy Product Launch Demo. Adding a preset creates a new editable event; it never replaces or alters an existing event. Showcase events use the existing Demo Mode, duplicate, and `.weblwk` import/export workflows.

## Camera calibration and tracking

- Calibration selects the camera, mirror/rotation, interaction crop, number and position of zones, and camera-to-Display mapping.
- Live inference uses the local MediaPipe Hand Landmarker Worker and local WASM/model files.
- Each hand has a stable tracker identity across nearby frames. Handedness is not an identity signal.
- One hand can occupy at most one zone; one zone accepts at most one hand.
- Open palm, size, tracking quality, frame age, and zone position must pass validation before hold advances.
- Tracking grace pauses incomplete hold. Invalid activation beyond grace resets it.
- Stale, out-of-order, wrong-source, or wrong-generation frames never advance hold.
- Demo Mode uses a separate simulated provider and follows the same validation and CeremonyEngine path. It requires explicit operator confirmation and is never camera evidence.

## Ceremony behavior

### Commitment and countdown

1. Operator explicitly Arms the ceremony before tracking can commit a launch.
2. Before commitment, every required zone must satisfy the configured hold. Tracking grace applies; stale frames and invalid activation do not earn progress.
3. Commitment occurs when all required holds complete. Activation locks and Automatic/Assisted modes start countdown immediately.
4. After commitment, participants may lower their hands. Tracking loss, camera failure, and tick gaps do not cancel countdown. A monotonic deadline advances to one `launchId`.
5. Operator Cancel and Emergency Stop remain explicit interventions. Assisted Mode can Trigger Launch early during countdown.
6. Manual Mode uses no camera and allows Operator to start countdown or trigger launch while Armed.

During COUNTDOWN, Display removes hand icons, activation zones, scanning, hold indicators, and hand-position instructions. Countdown becomes the focal point.

### Reveal selection

| Event setting | Behavior at countdown completion |
|---|---|
| No valid video reveal | Run the existing cinematic Launch Sequence, then Native Reveal with configured event visuals. |
| Valid video reveal | Enter REVEALED immediately and start the event video at timestamp 0. Skip Native Launch visuals and launch SFX. |

Video Reveal requirements:

- Use the configured event video and existing fit setting: `cover` by default or `contain` with black letterboxing.
- Preload and decode the first frame before Arm. If preflight fails, warn Operator and block Arm until the asset is corrected or removed.
- Show only the video on the public Display. Do not overlay a logo, title, headline, subtitle, controls, progress, activation visuals, loading UI, or additional SFX.
- Start automatically, hide native controls, preserve aspect ratio, play once, and use the event's audio enable/volume settings.
- Hold the final decoded frame until Reset. Do not loop or auto-reset Video Reveal.
- Deduplicate playback using `launchId`. Display reload/reconnect must not replay a finished video.
- Reset and Emergency Stop pause video/audio and return playback to time zero.
- Playback failure after launch uses a safe Native Reveal fallback and an Operator warning. The public Display shows no technical error.
- Test Playback in Appearance does not change authoritative ceremony state.

## Operator Dashboard

The Operator can manage events and assets, calibrate, configure ceremony settings, monitor Display readiness and diagnostics, and send Arm, Disarm, Start Countdown, Trigger Launch, Cancel, Reset, and Emergency Stop commands. Commands receive acknowledgements and duplicate command IDs do not execute twice.

A low-resolution transient preview may be requested from the Display-owned stream while the Control Room is visible and focused. Calibration and Diagnostics use a camera handoff: Display releases its provider and confirms before Operator opens a local preview provider.

## Persistence, offline operation, and recovery

- Persist event, asset, calibration, and preference data in IndexedDB.
- Validate saved/imported data on read.
- Preserve `.weblwk` imports and exports across the Ignite rebrand.
- Prepare local MediaPipe, WASM, font, and SFX assets before an event. Setup requires downloading the pinned model once; runtime then uses local assets with no external service requests.
- A second Display cannot create another runtime or camera stream.
- A new Operator controller session before commitment disarms the incomplete ceremony to READY. After commitment, countdown continues and retains launch identity.
- A Display reload may restore a matching same-tab committed checkpoint. Invalid, mismatched, or expired COUNTDOWN/LAUNCHING checkpoints warn Operator and block Arm until Reset. Recovery never auto-arms.

## Acceptance criteria

- Two hands can fill separate configured zones; one hand cannot fill both.
- Hold and grace follow event settings. Stale frames cannot add progress.
- Releasing hands after commitment does not cancel countdown.
- Cancel and Emergency Stop work as explicit interventions and no launch is duplicated.
- Video Reveal enters REVEALED directly at countdown zero, plays the configured video once, and retains the final frame until Reset.
- Browser focus changes do not create a second runtime or camera stream.
- Operators can import and export `.weblwk` events without losing configured assets.
- All three built-in themes render each shared ceremony state with distinct visual composition and consume the same normalized Display snapshot.
- Theme selection is available only when the ceremony is READY. Changing a theme does not change ceremony state, commitment, countdown, or launch identity.
- Appearance preview uses simulated visual state only and does not acquire the camera, create a CeremonyEngine, or send Display commands.
- Showcase presets add unique events without overwriting event or IndexedDB data. Presets can be edited, duplicated, used in Demo Mode, and exported.

## Development status

The maintainer manually tested Display-owned Live Mode with a real webcam in fullscreen on one setup and reported success. The full browser/hardware matrix, two-hand accuracy across conditions, long-duration soak, and commercial event readiness remain incomplete. Playwright uses fake camera/video and does not replace hardware validation.

## Roadmap

- Phase 6: themes, customization, and showcase presets; implemented on the review branch.
- Phase 7: performance, recovery, and broader hardware validation.
- Phase 8: release and event-readiness validation.

See [Architecture](ARCHITECTURE.md), [Implementation Plan](IMPLEMENTATION-PLAN.md), [Testing Strategy](TESTING-STRATEGY.md), and the [ADR index](README.md) for technical details.
