# SPEC

Specifications and reverse-engineered diagrams of the implemented system (Mermaid). Each diagram file lists its source files at the end.

Only implemented behavior is documented here. The design before implementation is in [requirements.md](../requirements.md).

- [er.md](er.md) - ER diagram of the D1 schema (migrations 0001 to 0012)
- [dfd.md](dfd.md) - data flow diagram (context and level 1)
- [sequence.md](sequence.md) - sequence diagrams: lead registration to fit, draft and contact record, reply and follow-up, stop by the store, weekly report, daily Cron Trigger, session check and sign-out
- [class.md](class.md) - class and module diagram of `src/core`
- [state.md](state.md) - lead state transition diagram (18 states)
- [usecase.md](usecase.md) - use cases per role (Owner, Sales rep, admin developer, store owner)
- [api/](api/) - OpenAPI 3.1 description of the JSON endpoints used by the app's pages
