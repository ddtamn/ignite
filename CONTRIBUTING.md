# Contributing to Ignite

Ignite is an early-stage project. Start with a focused issue or discussion before proposing a large change. The Display-owned runtime, single authoritative CeremonyEngine, event portability, and local camera processing are important project constraints.

## Development setup

Use Node.js 24 and pnpm 10.33.2. Runtime assets are prepared locally; this step downloads the pinned MediaPipe model and copies local WASM, font, and generated audio assets.

```sh
git clone https://github.com/ddtamn/ignite.git
cd ignite
corepack enable
pnpm install
pnpm assets:prepare
pnpm dev
```

Open `/operator` and `/display` on the same origin and browser profile. Live camera permission is requested in the Display window. Calibration and Diagnostics use an exclusive camera handoff.

## Branches and commits

Create a focused branch from `main`:

```text
feat/video-reveal
fix/operator-reconnect
docs/hardware-setup
```

Use Conventional Commits where practical:

```text
feat: skip launch scene for video reveal
fix: preserve final video frame after display reload
docs: clarify camera handoff
```

Keep each commit focused on one logical part. Do not combine unrelated formatting or redesign work with a functional change.

## Code and architecture

- Keep TypeScript strict and follow the existing Svelte 5 patterns and Biome formatting.
- Reuse the existing TrackingProvider, ActivationEngine, CeremonyEngine, and media components.
- `/display` is the single live runtime owner. Do not add a second camera stream, inference pipeline, or CeremonyEngine.
- New presentation themes must follow the [Theme Customization Guide](docs/THEME-CUSTOMIZATION-GUIDE.md), implement the shared renderer contract, and leave ceremony rules in the existing domain/engine modules.
- `/operator` sends commands and validated configuration through the versioned BroadcastChannel protocol. Commands need acknowledgements, sequence checks, and idempotency.
- Preserve the approved commitment point: a completed hold starts countdown; hand release, camera loss, and tick gaps do not cancel a committed countdown. Cancel and Emergency Stop remain explicit interventions.
- Do not change the `.weblwk` extension or bundle schema without a backward-compatible migration and discussion first.
- Keep camera frames and raw landmarks local. Do not add cloud processing or upload behavior without an approved architecture discussion.
- Do not add dependencies or make broad architecture changes without explaining the need in the issue or pull request.

## Verification

Run the checks that cover your change, then run the full suite before submitting:

```sh
pnpm check
pnpm lint
pnpm exec vitest run
pnpm test:e2e
pnpm build
```

Playwright uses a fake camera and generated test video. Those tests do not prove real webcam tracking under fullscreen, OS occlusion, or external-monitor conditions. Report simulated results separately from real hardware results.

## Pull requests

Include:

- What changed and why.
- Tests and checks run, with their actual results.
- Any user-visible behavior or event-format changes.
- Browser/OS/hardware details for manual testing, if relevant.
- A clear statement when hardware validation remains pending.

Do not attach camera recordings, screenshots containing people, raw landmarks, or diagnostic exports containing personal data. Diagnostic exports should be reviewed before sharing.

## Bug reports and feature requests

Use the issue forms in `.github/ISSUE_TEMPLATE/`. Include expected and actual behavior, steps to reproduce, browser and version, OS, and relevant logs. Do not put security vulnerabilities in public issues; follow [SECURITY.md](SECURITY.md).
