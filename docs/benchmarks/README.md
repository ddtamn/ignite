# Hardware Benchmarks

This folder contains results from real webcam runs only. Demo Mode and Playwright fake-camera runs are simulations and must not be reported as hardware benchmarks.

## Current evidence

[Brave GPU 1080p — 18 Dec 2026](2026-12-18-brave-gpu-1080p.md) records a 60-second Live Camera benchmark using one hand and two configured zones. It is a single-device sample, not a general performance guarantee.

The maintainer has separately reported that production Live Mode worked with a real webcam while the Display was fullscreen. That test confirms the main migration scenario on the tested setup; it is not a long-duration benchmark or a full browser/monitor compatibility matrix.

## Repeatable procedure

1. Record the device, OS, exact browser version, GPU/driver, webcam, capture resolution, and monitor layout.
2. Use Live Camera mode, not Demo Mode. Run the benchmark from Operator Diagnostics.
3. Run 60 seconds each for one hand stationary, two hands stationary, two hands moving, and no hands when feasible.
4. Export the diagnostic report and review it before sharing. Do not include camera frames, landmarks, palm positions, names, or private paths.
5. Record the capture/inference rate, latency, drop ratio, tracking loss, valid-zone rate, and any lifecycle gaps. Clearly mark any scenario that was not run.
6. Save a dated Markdown result in this folder. Attach no camera recording or biometric data.

Suggested report template:

```markdown
# Benchmark — YYYY-MM-DD — Device

- OS:
- Browser and version:
- CPU / GPU / RAM:
- Webcam / resolution / FPS:
- Monitor layout and Display mode:
- Mode: Live Camera (real hardware)

| Scenario | Duration | Capture FPS | Inference FPS | Latency avg/p95 | Drop ratio | Valid zones |
|---|---:|---:|---:|---:|---:|---:|
| One hand stationary | 60 s | | | | | |
| Two hands stationary | 60 s | | | | | |
| Two hands moving | 60 s | | | | | |
| No hands | 60 s | | | | | |

## Observations and limits
```

Do not infer broad compatibility from one workstation or from a simulated provider.
