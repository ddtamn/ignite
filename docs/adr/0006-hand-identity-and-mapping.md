# ADR-0006: Hand identity and coordinate mapping

- Status: Proposed
- Date: 2026-12-17

## Context

MediaPipe handedness can change when hands cross or the camera is mirrored. A single camera cannot establish that two hands belong to two different people. Camera coordinates also differ from Display coordinates.

## Decision

1. Track hand continuity with nearest-neighbor matching around palm center. Use handedness only as a tie-breaker, never as identity.
2. Assign hands to zones one-to-one. A hand cannot fill two zones, and a zone accepts one hand.
3. Define the MVP as two valid hands in two distinct zones. Do not claim that they come from two different people.
4. Map coordinates through a calibrated interaction rectangle after mirror and rotation. Store activation zones in normalized Display coordinates and account for display aspect ratio.
5. Do not use a four-point homography in the MVP. Add one only if field calibration demonstrates a need.
6. Use hysteresis: enter at the configured radius and exit at 1.15 times that radius.

## Consequences

- Calibration stays small and can be explained to an operator.
- The interaction is gesture-based rather than touchscreen-precise.
- Event guides must explain the one-person-two-hands limitation.
