# ADR-0007: BroadcastChannel protocol

- Status: Superseded for production message roles by ADR-0013; the same-origin BroadcastChannel decision remains.
- Date: 2026-12-17

## Current production protocol

The production channel is weblwk-ils.v2. Display owns the sole ceremony state. Operator sends validated configuration and commands with a controllerSessionId, increasing sequence, and idempotency commandId. Display returns explicit ACKs and publishes authoritative state, status, and sanitized diagnostics. Duplicate command IDs reuse the cached ACK and do not execute twice.

Separate Web Locks protect the Operator controller and Display runtime. Calibration waits for an acknowledged Display camera release before starting its local preview. An optional Control Room preview uses transient frames from the Display stream; it does not open another camera.

## Historical v1 decision

The first protocol used weblwk-ils.v1 and Operator-owned snapshots. Display accepted increasing session sequences, deduplicated launchId, and entered safe standby on controller timeout. ADR-0013 supersedes that state authority model. The database and .weblwk event format remain unchanged.

## Constraints

- BroadcastChannel works only within the same origin and browser storage partition.
- Messages contain configuration, ceremony state, status, and diagnostics, not uploaded event blobs.
- Production EStop commands bypass the ordinary command queue.
