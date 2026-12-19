# ignite.

**Every launch begins with a gesture.**

An open-source interactive launch system powered by real-time hand tracking. Turn ordinary screens into touchless ceremonial experiences.

Ignite is an early-development project at version `0.1.0-alpha`. It lets an operator prepare an event, calibrate activation zones, and run a launch ceremony on a regular monitor. The participants use a webcam and open-palm gestures. A touchscreen is not required.

Ignite is an open-source experiment by [weblwk](https://www.weblwk.id).

## Development status

Phases 0–5 are implemented in the published `0.1.0-alpha`, including the Display-owned live runtime. Phase 6 is implemented on the `feat/phase-6-themes` branch for review and is not part of the alpha release. The maintainer has tested Live Mode with a real webcam while the Ceremony Display was fullscreen and confirmed that interaction worked.

The project remains in alpha. The full hardware and browser matrix, long-duration operation, two-hand accuracy across conditions, and readiness for commercial events have not been fully validated. Phase 6 is awaiting review on this branch; Phases 7–8 remain on the roadmap.

## Features

- Live hand tracking with MediaPipe in a local Web Worker.
- Three distinct Canvas 2D themes: Signature, Corporate, and Energy, with color presets and simulated state previews in Appearance.
- Three editable event showcase presets that can be duplicated, tried in Demo Mode, and exported.
- One-to-one hand-to-zone assignment, open-palm validation, configurable hold and tracking-loss grace.
- A commitment point: after all required zones finish their hold, countdown continues without tracking. The operator can still Cancel or use Emergency Stop.
- Display-owned camera, tracking, ceremony state, timer, rendering, audio and video playback. The Operator Dashboard sends commands and receives state.
- Native Reveal with a cinematic launch sequence, or fullscreen Video Reveal. A configured video begins as soon as countdown reaches zero and becomes the only Display content.
- Event editing, calibration, Demo Mode, readiness checks, diagnostics and `.weblwk` event export/import.
- Local IndexedDB storage and offline runtime after local assets are prepared.
- No touchscreen or cloud camera processing.

## How it works

The Display is the only ceremony runtime owner. The Operator is a remote controller on the same browser origin. A Web Lock prevents a second Display runtime from opening another camera or CeremonyEngine.

```mermaid
flowchart LR
    Operator[Operator Dashboard<br/>events, calibration, commands] <-->|BroadcastChannel v2<br/>commands, ACKs, state| Display[Ceremony Display<br/>authoritative runtime]
    Display --> Camera[Webcam stream]
    Camera --> Worker[MediaPipe Web Worker]
    Worker --> Tracking[Tracking and activation zones]
    Tracking --> Ceremony[ActivationEngine and CeremonyEngine]
    Ceremony --> Display
    Display --> Render[Canvas, Native Reveal, or Video Reveal]
    Operator <--> IDB[(Shared local IndexedDB<br/>events and assets)]
    Display <--> IDB
```

The browser keeps camera frames and inference local. The app includes no backend service. When the Control Room is visible and focused, it can request a small transient camera preview from Display. The app does not store that preview. Optional diagnostic exports contain status and metrics; review an export before sharing it.

## Demo video

[Download the full-quality Ignite demo (MP4, about 60 seconds)](https://github.com/ddtamn/ignite/releases/download/v0.1.0-alpha/ignite-demo.mp4)

The original 1080 × 1920 H.264 video with AAC stereo audio is attached to the GitHub release. GitHub serves it as a download; it is not stored in Git history or recompressed, so clones stay small and the source quality is preserved.

## Technology

- TypeScript, Svelte 5 and SvelteKit
- MediaPipe Tasks Vision and Web Workers
- Canvas 2D rendering
- IndexedDB for local event and asset storage
- BroadcastChannel and Web Locks for same-origin control and runtime ownership
- Vitest and Playwright

## Requirements

- Node.js `24.22.3` or compatible Node 24 release
- pnpm `10.33.2` or compatible pnpm 10 release
- A desktop Chromium-based browser. Brave is the primary manual test target; Chrome and Edge are compatibility targets.
- A webcam for Live Mode. A 720p or 1080p UVC camera at 30 FPS is a practical starting point.
- A second monitor is optional. The Ceremony Display can run fullscreen on the same or an external monitor.

The project has not established a universal minimum hardware profile. A one-hand 1080p benchmark exists; formal two-hand accuracy and broader hardware testing are still pending.

## Quick start

Clone the repository after it is published, then prepare local runtime assets:

```sh
git clone https://github.com/ddtamn/ignite.git
cd ignite
corepack enable
pnpm install
pnpm assets:prepare
pnpm build
pnpm start:local
```

Open the Operator Dashboard and Ceremony Display in the same browser profile and origin:

- Operator: <http://127.0.0.1:4173/operator>
- Ceremony Display: <http://127.0.0.1:4173/display>

`pnpm assets:prepare` downloads the pinned MediaPipe Hand Landmarker model and copies the MediaPipe WASM, Inter font and generated sound effects into local runtime folders. It needs network access during setup. After assets are prepared, the app runs locally without cloud processing or external runtime requests.

Allow camera access in the Ceremony Display window when starting Live Mode. Calibration uses an explicit camera handoff so Operator and Display do not open overlapping live streams.

## Development

```sh
pnpm install
pnpm assets:prepare
pnpm dev
```

Useful checks:

```sh
pnpm check
pnpm lint
pnpm exec vitest run
pnpm test:e2e
pnpm build
```

Playwright uses a fake camera and generated test video. Those tests verify browser behavior and do not replace webcam hardware validation.

## Production build and local operation

`pnpm build` writes the static app to `build/`. `pnpm start:local` serves that build at `127.0.0.1:4173`. Use the same origin for both windows because Ignite uses BroadcastChannel and IndexedDB within one browser profile.

The Operator Dashboard provides:

- Event creation, configuration, asset management and `.weblwk` import/export.
- Calibration with a local camera preview after the Display releases camera ownership.
- Start Live, Demo, Arm, Cancel, Reset and Emergency Stop commands.
- Runtime monitoring and diagnostic export.

The Ceremony Display owns Live Mode and plays configured Native or Video Reveal. For Video Reveal, countdown zero goes directly to the preloaded fullscreen video. The video plays once; the final frame remains until Reset.

For offline event portability, export the event as `.weblwk` and import it into the local browser database on the event machine. The extension and bundle schema remain compatible with existing exports.

## Known limitations

- Full camera accuracy across people, lighting, distance and webcam models has not been established.
- Playwright and fake camera tests do not prove physical tracking under OS window occlusion or across monitor layouts.
- Chrome and Edge hardware compatibility, long fullscreen soak tests, and commercial event readiness need more validation.
- The sample event can be edited or replaced. Ignite does not force its branding onto event logos, names or reveal content.

## Roadmap

- Phase 6: themes, customization, and showcase presets (implemented on the review branch).
- Phase 7: production hardening, performance and hardware validation.
- Phase 8: release readiness and event-operation validation.

Phases 7–8 have not started. Phase 6 is awaiting maintainer review and a separate release decision.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Report bugs with [the bug template](.github/ISSUE_TEMPLATE/bug_report.yml), propose changes with [the feature template](.github/ISSUE_TEMPLATE/feature_request.yml), and use [the hardware report template](.github/ISSUE_TEMPLATE/hardware_compatibility.yml) for device results.

## License

Ignite source code is licensed under the MIT License, Copyright (c) 2026 ddtamn. Creator attribution remains “An open-source experiment by weblwk.” Third-party components retain their own terms in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The MIT terms for `kumo-svelte@0.20.0` are recorded in [Third-Party Notices](THIRD_PARTY_NOTICES.md), including the package registry metadata discrepancy.

## Credits

Ignite is an open-source experiment by [weblwk](https://www.weblwk.id). It uses MediaPipe Tasks Vision, Inter, Kumo Svelte, fflate and Zod. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for licenses and asset sources.
