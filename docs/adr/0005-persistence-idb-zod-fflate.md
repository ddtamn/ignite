# ADR-0005: Local persistence with IndexedDB, Zod, and fflate

- Status: Proposed
- Date: 2026-12-17

## Context

Event profiles, calibration, preferences, and uploaded media must remain local and portable. Imported files are untrusted and must be validated before use.

## Decision

1. Store events, assets, calibrations, settings, and schema metadata in the IndexedDB database weblwk-ils.
2. Validate event, calibration, and bundle data with Zod when reading it from storage or import files.
3. Keep the existing .weblwk ZIP format, built with fflate. It contains a manifest, event data, optional calibration, and asset files.
4. Retain schema versioning and sequential migrations. Preserve the old data if a migration fails.
5. Validate MIME from file content, reject script-capable or unsupported types, and apply size limits.
6. Do not store camera frames, screenshots, recordings, or raw landmarks in IndexedDB.

## Consequences

- Events work offline and move between installations in one portable file.
- Import handling must continue to reject path traversal, MIME spoofing, oversized files, and unsupported schemas.
- Keep the .weblwk extension and existing bundle format backward compatible.
