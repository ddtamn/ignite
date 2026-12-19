# ADR-0008: Presentation Themes and the Operator Component Boundary

- Status: **Accepted and implemented**
- Decision date: 2026-12-17
- Phase 6 implementation: 2026-12-19
- Related: ADR-0004, ADR-0010, ADR-0013

## Context

Ignite needs configurable stage visuals without giving a theme control over tracking, activation, countdown, or launch. Operator controls need accessible form components, while Ceremony Display needs a renderer sized for fullscreen output.

## Decision

1. Keep theme rendering behind ThemeStage and a shared ThemeRenderer interface. A registry maps event theme IDs to Signature, Corporate, and Energy renderers.
2. Renderers consume normalized RenderScene, RenderStyle, and QualityLevel values. They do not import ActivationEngine, CeremonyEngine, camera, or MediaPipe.
3. Keep ceremony lifecycle and all safety guards shared. Theme selection is presentation state only and is locked on the active event outside READY.
4. Keep theme choices and style configuration in validated event fields. Presets apply only the existing theme ID and branding colors; imported events cannot provide scripts or arbitrary CSS.
5. Keep Kumo Svelte in Operator pages. Ceremony Display uses its shared Canvas 2D renderer, CSS, event logos, and configured media.
6. Keep Operator status colors separate from event colors. Stage palettes use event branding colors and allow light/dark Corporate variants.
7. Operator Appearance previews use ThemeStage with simulated state snapshots. Preview does not request a camera, create an authoritative ceremony runtime, or send Display commands.

## Consequences

- Signature, Corporate, and Energy have separate visual compositions while sharing the same ceremony state, countdown commitment, video reveal, and recovery behavior.
- Native Reveal uses the selected theme. A valid configured Video Reveal still takes over the entire Display without overlays from any theme.
- The stage render loop remains visual-only. Countdown hides tracking feedback and stays the focal point.
- Event schema version and .weblwk format do not change. Existing theme IDs and event branding remain valid.
- Canvas2D, bounded particle counts, the existing adaptive quality setting, and reduced-motion handling are reused. No dependency or new rendering engine was added.
