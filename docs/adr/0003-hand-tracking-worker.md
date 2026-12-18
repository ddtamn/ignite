# ADR-0003: MediaPipe inference in a Web Worker

- Status: Proposed
- Date: 2026-12-17

## Context

MediaPipe detectForVideo is synchronous and can block its caller. A growing frame queue would increase tracking latency when inference is slower than capture.

## Decision

1. Run MediaPipe Hand Landmarker inference in a dedicated Web Worker.
2. Display captures a video frame, creates an ImageBitmap, and transfers it to the Worker. The Worker closes the bitmap after use.
3. Allow only one in-flight frame. Drop new frames while inference is busy instead of building a backlog.
4. Prefer requestVideoFrameCallback for capture, with the existing fallback. Limit inference to the configured FPS.
5. Load the bundle and WASM from local assets. Do not use a CDN.
6. Try the GPU delegate, then fall back to CPU with an operator warning if needed.
7. Use monotonic capture timestamps and reject stale or out-of-order results.
8. Keep rendering on the main thread. The Worker does not touch the DOM.

The production Display page owns the provider lifecycle. This ADR records the inference boundary; it does not claim that Workers avoid browser throttling.

## Consequences

- The UI and renderer remain responsive while inference runs.
- CPU fallback may increase latency; hold and countdown use monotonic time, not frame count.
- Worker startup and disposal require explicit lifecycle handling.
