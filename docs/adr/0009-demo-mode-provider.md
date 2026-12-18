# ADR-0009: Demo Mode uses a separate simulated provider

- Status: Proposed
- Date: 2026-12-17

## Context

Rehearsals, E2E tests, and demonstrations need hand input without a camera. Demo must not activate accidentally or bypass production tracking and ceremony guards.

## Decision

1. Use the TrackingProvider boundary for both MediaPipe and simulated frames.
2. Enable Demo only through an explicit Operator action and confirmation. Do not auto-enable it through a query string or build flag.
3. Do not persist Demo mode across an Operator restart.
4. Label Demo clearly in Operator. The public Display can remain free of a Demo watermark unless the operator selects one.
5. Route simulated frames through the same gesture, zone, hold, and CeremonyEngine checks as Live frames.
6. Permit only one provider at a time. Stop the old provider and reject frames with a stale source or generation.
7. Mark simulated diagnostics as simulated; they are not camera or hardware validation.

## Consequences

- Demo uses the production ceremony path without webcam permission.
- E2E tests can exercise the UI rather than bypassing CeremonyEngine.
- Demo results must never be reported as real camera accuracy.
