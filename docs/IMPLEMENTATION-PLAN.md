# Implementation Status and Roadmap

## Project status

Ignite is an early-development alpha at version `0.2.0-alpha`. Phases 0–6 are implemented, including migration to the Display-owned production runtime and the Signature, Corporate, and Energy themes. The maintainer reports successful production Live Mode interaction with a real webcam while the Ceremony Display was fullscreen on one setup. Phase 6 direct testing was reported successful; broad hardware coverage remains incomplete.

This status is not a claim of universal hardware compatibility, commercial event readiness, or completion of Phases 7–8.

## Completed phases

| Phase | Scope | Current result |
|---|---|---|
| 0 — Research and planning | Product boundaries, architecture, tracking feasibility, and implementation gates | Completed; decisions recorded in the ADRs. |
| 1 — Foundation | SvelteKit/TypeScript application, domain schemas, local persistence, static build and test setup | Implemented. |
| 2 — Hand tracking | MediaPipe Worker, local assets, calibration, palm/gesture tracking, stale-frame protection and diagnostics | Implemented. Hardware evidence is partial; see [benchmarks](benchmarks/README.md). |
| 3 — Ceremony engine | Activation, hold, countdown, launch/reveal state transitions, safety guards and persistence | Implemented. Commitment semantics are in [ADR-0010](adr/0010-tick-gap-guard.md). |
| 4 — Operator Dashboard | Events, Appearance, calibration, ceremony settings, diagnostics, Demo/Live controls, import/export | Implemented. |
| 5 — Ceremony Display | Public rendering, video/audio reveal, fullscreen and Display-owned live runtime | Implemented. Production fullscreen webcam test is maintainer-reported PASS on one setup. |
| 6 — Themes and showcase | Signature, Corporate, Energy, Appearance presets and simulated preview, editable showcase events | Included in `0.2.0-alpha`; broad hardware validation remains pending. |

Phase 4–5 originally used an Operator-owned live runtime and failed the maintainer's fullscreen hardware retest. The exact failing pipeline stage was not captured. The isolated Display-owned PoC passed on a real webcam, Option B was approved, and production `/display` was migrated and manually tested successfully. The historical investigation and remaining hardware limits are documented in [the investigation report](investigations/2026-12-18-fullscreen-runtime-investigation.md) and [ADR-0013](adr/0013-display-owned-runtime-evaluation.md).

## Accepted runtime and ceremony constraints

- `/display` is the sole owner of live camera, frame capture, inference calls, tracking, ActivationEngine, CeremonyEngine, tick scheduling, rendering, and playback.
- `/operator` is the configuration, monitoring, calibration, and remote command client.
- There is one authoritative ceremony runtime and at most one live camera/inference pipeline. Duplicate Display ownership fails closed.
- Operator and Display synchronize through the existing same-origin BroadcastChannel protocol, explicit acknowledgements, session/sequence checks, and idempotency keys.
- Calibration uses an explicit camera handoff. Demo Mode uses a simulated provider and is not real camera evidence.
- All required activation zones must complete their configured hold before commitment. Before that point, tracking grace and stale-frame guards apply.
- After commitment, hands may be released; tracking loss, camera fault, and tick gaps do not cancel countdown. Cancel and Emergency Stop remain available.
- Valid Video Reveal begins directly at countdown completion, uses the configured event asset, plays once, and holds the final frame. Native Reveal remains the path when no valid video is configured.
- `.weblwk` exports, IndexedDB identifiers, and the existing protocol identifiers remain backward compatible through the rebrand.

## Phase 6 implementation record

Implemented a shared renderer registry for Signature, Corporate, and Energy. The renderers consume common normalized snapshots; each has a different Canvas 2D composition. Theme selection is guarded to READY, while simulated Appearance preview is isolated from camera and ceremony state. Added light/dark Corporate and Signature/Energy color presets, organizer logo upload/rendering, and additive editable showcase event presets. No schema migration or new dependency was needed.

## Remaining roadmap

### Phase 7 — Production hardening

Expand performance, recovery, accessibility, security, and hardware/browser validation, including long fullscreen runs and external-monitor setups. No Phase 7 work has started.

### Phase 8 — Release and event validation

Complete the event-operation acceptance gate, publish release artifacts only after licensing and maintainer approval, and document validated hardware configurations. No Phase 8 work has started.

## Verification records

Current commands and the final alpha-preparation run are recorded in [Testing Strategy](TESTING-STRATEGY.md). Hardware evidence is separated in [Benchmarks](benchmarks/README.md) and the [manual acceptance runbook](MANUAL-ACCEPTANCE-PHASE-4-5.md). Automated and simulated testing do not replace hardware testing.

## Publication gate

The source code uses MIT with copyright held by `ddtamn`; creator attribution remains “An open-source experiment by weblwk.” Kumo Svelte is treated as MIT based on the exact artifact's bundled LICENSE, the upstream project LICENSE/README, and maintainer confirmation. The conflicting npm registry license field is recorded in [Third-Party Notices](../THIRD_PARTY_NOTICES.md).
