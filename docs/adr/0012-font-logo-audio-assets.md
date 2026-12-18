# ADR-0012: Local Inter font, configurable event logos, and CC0 sound effects

- Status: Accepted by the owner on 2026-12-17
- Date: 2026-12-17

## Context

The earlier design used a text placeholder because the official weblwk logo was not available. Runtime assets must work offline and have clear source and license records.

## Decision

1. Use the Inter Variable Latin font locally under the SIL Open Font License 1.1. Do not load fonts from a CDN.
2. Keep logos, backgrounds, and reveal media in event configuration. Ignite's global brand does not overwrite a user's event branding.
3. Generate built-in sound effects in scripts/prepare-runtime-assets.mjs with deterministic waveforms. Release those effects under CC0 1.0; do not use third-party samples.
4. Keep an attribution and license record with runtime assets.

## Consequences

- The application works offline after its runtime assets have been prepared.
- The bundled font and SFX licenses ship with the project.
- Any future logo, audio, or video asset needs an explicit source and distribution-rights check.
