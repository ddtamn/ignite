# Theme Customization Guide

This guide describes the Phase 6 theme API implemented in Ignite. It covers presentation code only. Themes never own the live runtime, camera, activation rules, or ceremony transitions.

## Built-in themes

| Theme | Visual treatment | Suggested use |
|---|---|---|
| Signature | Dark monochrome, fine palm rings, restrained particles, and a cinematic curtain transition. | Technology launches, creative studios, modern brands. |
| Corporate | Formal corner framing, numbered zones, measured line work, and legible event typography. Supports event-configured light or dark colors. | Government, companies, education, formal events. |
| Energy | Bounded particles move toward occupied zones; waves and rays converge through Launch. | Product launches, exhibitions, festivals, creative events. |

Every theme uses the selected event background, accent and text colors, effects intensity, and rendering-quality setting. Appearance includes a few color presets; operators can edit the colors after applying one.

## Rendering contract

The renderer contract in docs/ARCHITECTURE and src/lib/themes/types.ts provides these methods:

- attachContext(ctx) supplies the Display Canvas 2D context.
- resize(width, height, dpr) receives CSS dimensions and the capped pixel ratio.
- render(scene, nowMs, style, quality) paints one visual frame from current Display state.
- dispose() releases renderer-owned arrays and references.

RenderScene contains the normalized stage scene, ceremony state, current zones, hold progress, commitment state, and monotonic Launch/Reveal elapsed times. RenderStyle contains event colors and effect intensity. QualityLevel is selected by the existing Low/Balanced/High/Auto setting.

The registry in src/lib/themes/registry.ts maps each validated theme ID to its renderer. ThemeStage owns renderer lifecycle and the visual animation loop. Renderers must not create timers for ceremony decisions, read the camera, import ceremony engines, or send commands.

## Adding a theme

1. Add the theme ID to the ThemeId type and validated event schema. Keep existing IDs unchanged for saved-event compatibility.
2. Implement a ThemeRenderer in src/lib/themes/. Reuse color conversion and tracking markers from canvas-utils.ts; keep theme-specific composition and motion in the renderer.
3. Register the theme in THEME_DEFINITIONS and createThemeRenderer.
4. Add at least one color preset in src/lib/domain/showcase-presets.ts. Presets may change theme ID and existing color fields; they must not add arbitrary CSS or script to event data.
5. Add a short operator-facing description in Appearance and a default showcase only when it helps users try the theme.
6. Add unit tests for registry/presets, component tests for scene states, and an E2E test for selection, persistence, previews, and a Demo Mode run.

## Scene and safety requirements

All renderers receive the shared Display state. Draw zones only from the provided tracking snapshot; never infer or invent a hand, activation, or hold result.

- READY renders Standby.
- ARMED, TRACKING, and HOLDING may show actual zone occupancy, grace, and hold progress.
- COUNTDOWN hides hands, activation zones, scanning, hold meters, and tracking instructions. Keep the countdown as the primary focal point.
- LAUNCHING animates from the shared monotonic elapsed time.
- REVEALED supports Native Reveal. When a valid event video is configured, ThemeStage uses the shared video-only layer and hides all theme content.
- SAFE standby remains calm and readable.
- Emergency Stop, Reset, and theme rendering cannot change ceremony authority or commitment.

## Preview and testing

Appearance previews mount ThemeStage with preview=true and synthetic DisplayZoneSnapshot values. The preview does not open getUserMedia, create a CeremonySession, mutate the active event, or send BroadcastChannel commands. Keep the preview label explicit that its tracking feedback is simulated.

Use pnpm exec vitest run for renderer and domain tests, pnpm test:e2e for the browser flow, pnpm check, pnpm lint, and pnpm build for final validation. Playwright screenshots and fake camera input do not count as physical webcam or fullscreen hardware evidence.
