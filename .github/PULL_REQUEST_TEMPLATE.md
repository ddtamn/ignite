## Summary

Describe the change and the problem it solves.

## Scope

- [ ] This PR changes one focused area.
- [ ] It does not add a second camera stream or CeremonyEngine.
- [ ] It keeps camera processing local.
- [ ] It preserves `.weblwk` event import/export compatibility, or documents a backward-compatible migration.

## Verification

- [ ] `pnpm check`
- [ ] `pnpm lint`
- [ ] Relevant Vitest tests
- [ ] Relevant Playwright E2E
- [ ] `pnpm build`
- [ ] Manual browser/hardware check, if relevant

List the commands and actual results. Mark fake-camera or visibility simulations as simulated; they are not hardware evidence.

## Hardware results

If tested, include operating system, browser/version, CPU, GPU, RAM, webcam/resolution, monitor setup, Live/Demo mode, and the number of hands tested. Do not attach camera footage or raw landmarks. Review diagnostic exports before sharing.

## Compatibility and safety

Describe any event schema/export, ceremony state, camera lifecycle, command protocol, commitment, countdown, or reveal changes.
