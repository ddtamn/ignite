# ADR-0001: Operator as the single remote command controller

- Status: Superseded for live runtime ownership by accepted ADR-0013. Operator remains the only remote command controller.
- Date: 2026-12-17

## Context

Ignite uses separate Operator and Ceremony Display windows. They can reload or close independently. If both ran a CeremonyEngine, their states could split and produce duplicate or unexpected launches.

## Decision

1. Only one CeremonyEngine may be active. ADR-0013 assigns it to the Display runtime.
2. Operator is the single remote command authority. It sends validated configuration and explicit commands, then mirrors the authoritative Display state.
3. A Display Web Lock prevents a second Display from opening another live provider or CeremonyEngine.
4. Recovery never auto-arms. Before commitment, a new Operator session returns an incomplete ceremony to READY. After commitment, the Display countdown continues and retains its launch identity.

## Consequences

- One FSM owns safety guards and launch deduplication.
- Operator disconnect before commitment cancels the incomplete activation and stops the provider.
- Display reads event assets from the same-origin IndexedDB. Commands and state use BroadcastChannel.
