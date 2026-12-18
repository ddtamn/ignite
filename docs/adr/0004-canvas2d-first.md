# ADR-0004: Canvas 2D first, with Three.js behind a benchmark gate

- Status: Proposed
- Date: 2026-12-17

## Context

The Ceremony Display needs particles, activation rings, hold progress, countdown, and reveal motion at 1080p and higher. The project can use Canvas 2D with DOM typography or add a WebGL renderer.

## Decision

1. Use Canvas 2D for generated visuals and DOM/CSS for typography, logos, and reveal media.
2. Keep renderer access behind the existing theme/rendering boundary.
3. Do not add Three.js until a benchmark on target hardware shows that Canvas 2D misses the frame budget or cannot deliver the approved visual composition.
4. Limit particle count and DPR by the configured quality level.

## Consequences

- The current build has no WebGL dependency or WebGL context-loss path.
- Volumetric effects and post-processing are outside the current renderer.
- A later renderer change needs hardware evidence and a separate architecture review.
