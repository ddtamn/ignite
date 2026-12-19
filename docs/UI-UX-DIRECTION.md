# UI and Experience Direction

This document records the current product direction. It is not a redesign brief. Event names, logos, colors, media, and copy remain configurable by the operator; Ignite branding must not overwrite event branding.

## Product surfaces

Ignite has two distinct surfaces:

- **Operator Dashboard** is a practical control room for event setup, camera calibration, readiness, diagnostics, and explicit ceremony commands.
- **Ceremony Display** is the public-facing stage experience. It must remain readable at a distance and avoid exposing technical errors or diagnostic detail to the audience.

The Display owns the live camera and ceremony runtime. The Operator surface sends commands and presents monitoring information. See [Architecture](ARCHITECTURE.md) and [ADR-0013](adr/0013-display-owned-runtime-evaluation.md).

## Visual and interaction principles

- Keep controls direct and state-specific. Use confirmation for actions that can stop, reset, arm, or launch a ceremony.
- Show real status only. Do not add decorative charts, fake telemetry, or a status indicator that is not backed by runtime state.
- Use motion to explain a state change or guide attention. Ambient motion should remain restrained and respect reduced-motion preferences.
- Keep event branding separate from product branding. An uploaded logo or configured headline belongs to the event.
- Keep technical diagnostics in the Operator Dashboard. Public Display errors should resolve to a safe presentation and an operator warning.
- Maintain keyboard access, visible focus, and readable contrast in both dashboard color modes.

## Current implementation

- The Operator Dashboard includes a Light/Dark icon switch in the header. Until the operator makes an explicit choice, the dashboard follows the operating-system preference. The explicit choice persists locally.
- Ceremony visuals are rendered by the Display and use the selected event configuration.
- Signature, Corporate, and Energy use distinct Canvas 2D compositions while sharing the same ceremony lifecycle and tracking data. Corporate uses restrained geometric framing and supports light or dark event colors. Energy uses bounded, gesture-responsive particles and launch waves. Signature keeps the established dark gallery look.
- Appearance offers theme selection, color presets, editable brand colors, event and organizer logos, background, effect intensity, render quality, and a simulated state preview. The preview does not open the camera or affect authoritative ceremony state. Theme changes on the active event are locked outside READY.
- Event management offers three fictional showcase profiles. Adding one creates a new event record; it does not overwrite existing event data.
- During activation, the Display can show zones and hand/hold feedback. Once the configured hold completes, all tracking feedback disappears and the countdown becomes the focal point.
- Native Reveal retains the existing native launch and reveal presentation.
- If a valid reveal video is configured, the Display transitions directly from completed countdown to fullscreen video. The video is the only visible content, plays once, and holds its final frame until Reset. See [the event operation guide](EVENT-OPERATION-GUIDE.md).
- Video fit can use Cover or Contain while preserving aspect ratio; letterboxing is black.

## Future work

Phase 6 themes and showcase presets are implemented on the review branch. Later refinements should preserve the shared Display-owned runtime, event configuration, and `.weblwk` portability. Phase 7 performance and hardware hardening and Phase 8 event readiness remain future work.
