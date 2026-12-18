# ADR-0008: Presentation themes and the Operator component boundary

- Status: Proposed
- Date: 2026-12-17

## Context

Themes share one ceremony lifecycle but need distinct visual treatments. The Operator needs accessible controls; the Ceremony Display needs a fullscreen presentation.

## Decision

1. Keep theme rendering behind the existing presentation boundary. Themes receive normalized Display state and do not import ActivationEngine or CeremonyEngine.
2. Keep activation, timing, and ceremony transitions in domain and engine modules. A theme cannot change launch behavior.
3. Let event configuration select theme colors, typography, logos, backgrounds, and effect intensity. Do not execute script or arbitrary CSS from imported events.
4. Use Kumo Svelte for Operator controls. Ceremony Display uses its own Canvas 2D and CSS presentation.
5. Keep Operator status colors independent from event branding.

## Consequences

- A theme change does not change safety rules or ceremony state.
- The Operator and Display keep separate presentation layers.
- Corporate and Energy themes remain roadmap work; Signature is the implemented theme.
