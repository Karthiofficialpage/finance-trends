# trend-core

The TypeScript strategy and alert engine, shared by the web app (replay mode) and the Chrome extension
(`extension/`, bundled with the `@trend/core` alias). No React, no DOM except `chime.ts`.

- `strategy.ts`, `zones.ts`: line-for-line port of `backend/app/ml/strategy.py` and `zones.py`.
  `extension/tests/parity.test.ts` checks they match the Python exactly.
- `alerts.ts`: which alerts a result contains and which are new, tested by replaying days minute by minute.
- `session.ts`: IST session handling. Times here are real Unix seconds (UTC); the web app's bar times are
  IST wall clock stored as UTC, so `src/lib/replay.ts` shifts them by 5:30 on the way in and out.
