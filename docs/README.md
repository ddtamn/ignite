# Documentation

This index links to the public Ignite product, architecture, operations, and test documentation.

## Project and operation

- [Product requirements](PRD.md)
- [Architecture](ARCHITECTURE.md)
- [Event operation guide](EVENT-OPERATION-GUIDE.md)
- [Hand tracking and calibration](HAND-TRACKING.md)
- [Manual acceptance runbook](MANUAL-ACCEPTANCE-PHASE-4-5.md)
- [Testing strategy](TESTING-STRATEGY.md)
- [Implementation status and roadmap](IMPLEMENTATION-PLAN.md)
- [UI direction](UI-UX-DIRECTION.md)
- [Theme customization guide](THEME-CUSTOMIZATION-GUIDE.md)

## Architecture decisions

- [ADR index](adr/)
- [ADR-0001: single remote controller](adr/0001-operator-authoritative-controller.md)
- [ADR-0002: static app and local server](adr/0002-static-spa-local-server.md)
- [ADR-0003: MediaPipe worker](adr/0003-hand-tracking-worker.md)
- [ADR-0004: Canvas 2D renderer](adr/0004-canvas2d-first.md)
- [ADR-0005: local persistence and event bundles](adr/0005-persistence-idb-zod-fflate.md)
- [ADR-0006: hand identity and coordinate mapping](adr/0006-hand-identity-and-mapping.md)
- [ADR-0007: BroadcastChannel protocol](adr/0007-broadcastchannel-protocol.md)
- [ADR-0008: theme boundary](adr/0008-theme-system-kumo-boundary.md)
- [ADR-0009: Demo Mode provider](adr/0009-demo-mode-provider.md)
- [ADR-0010: tick gaps and commitment](adr/0010-tick-gap-guard.md)
- [ADR-0011: hardware baseline](adr/0011-hardware-baseline.md)
- [ADR-0012: fonts and audio assets](adr/0012-font-logo-audio-assets.md)
- [ADR-0013: Display-owned runtime](adr/0013-display-owned-runtime-evaluation.md)

## Validation records

- [Brave GPU benchmark](benchmarks/2026-12-18-brave-gpu-1080p.md)
- [Benchmark report format](benchmarks/README.md)
- [Fullscreen investigation and current validation status](investigations/2026-12-18-fullscreen-runtime-investigation.md)
- [Display-owned PoC hardware runbook](RUNTIME-POC-MANUAL-TEST.md)
