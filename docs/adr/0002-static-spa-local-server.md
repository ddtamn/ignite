# ADR-0002: Static SPA and local server

- Status: Proposed
- Date: 2026-12-17

## Context

The MVP needs no backend or server-side rendering. Camera access requires a secure browser context, so the app cannot be opened reliably with file URLs. Event assets and runtime libraries must work offline after setup.

## Decision

1. Build a static SvelteKit single-page app with adapter-static and an index fallback for client routes.
2. Do not use enhanced image processing for event assets; operators upload them at runtime and store them in IndexedDB.
3. Serve the production build with scripts/serve.mjs on 127.0.0.1:4173. The local server returns index.html for client routes and serves the prepared runtime assets.
4. Do not add a service worker in this MVP. Prepare MediaPipe WASM, the Hand Landmarker model, Inter, and generated SFX locally before the event.
5. Keep .weblwk event bundles portable between browser profiles.

## Consequences

- No hosting or network service is needed during an event.
- Users must run the local server and prepare runtime assets once before offline operation.
- The app has no SSR or public search-indexing goal.
