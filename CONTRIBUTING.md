# Contributing to J-Master

Thanks for the interest. A few ground rules keep this codebase what it is.

## The one rule that matters

**Every DSP claim gets measured.** If your change says it boosts, cuts,
detects, or preserves something, prove it with numbers before opening the
PR, and leave the proof behind as a test. `npm test` runs the suite in
`tests/` (node's own runner, no framework; `npm test -- limiter` runs the
suites whose file name contains "limiter"). The pattern used throughout:
synthesize a signal with known ground truth (`tests/lib/signals.ts`), run it
through the real chain or the real export path, measure the output. For
anything that needs the running app there is a scripting hook: open DevTools
and drive `window.__jmaster` (`store`, `engine`, `chainParams()`). See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) → *Verification*, and the phase
lessons in the same file before touching any band processing.

## Practicalities

- `npm run dev` for the browser-hosted renderer, `npm run dev:app` for the
  full Electron shell. `npm run typecheck` and `npm test` must pass. CI runs
  both, builds the app, packages it unsigned and smoke-tests it
  (`scripts/smoke.mjs`), on x64 and on Windows on ARM.
- State changes get a test too: `tests/store.test.ts` runs the real store
  under node (`tests/lib/store-harness.ts`).
- Never let an automated run press a save or render button: it opens a
  native dialog on someone's screen. The same goes for a real microphone:
  the recorder is tested with Chromium's made-up one, and `JMASTER_MUSIC`
  keeps its takes out of the Music folder
  ([how](docs/ARCHITECTURE.md#verification)).
- DSP lives in `src/audio/dsp/` and runs in both the worklet and the render
  worker; rebuild bundles with `npm run audio:build` after touching it.
- Write for somebody who has never mastered a song: a plain word before a
  figure, a button that says exactly what it does, one name for a thing
  everywhere. What a new thing is called goes into `src/lib/places.ts`,
  `settings.ts` or `commands.ts`, so that the search finds it too
  ([how the interface is built](docs/ARCHITECTURE.md#interface)).
- Keep the design language: paper, graphite and one signal orange, square
  corners, hairlines, no gradients, no shadows, no emoji. Words are
  sentences in Archivo, figures are mono, capitals are for the few big
  headlines, and nothing is smaller than 12 px. A screen has one orange
  button. When in doubt, look at an existing tab.
- Preview and export must stay numerically consistent (the WYSIWYG
  contract). Anything that processes audio in only one of the two paths, or
  decides anything per processing block, will be declined.
- One feature per PR, with the measurement in the description.
- Releases are signed on the publisher's PC (`npm run release`), the only
  place the signing key is. Your builds (`npm run dist`) come out unsigned,
  and that's fine for trying them.

## License

Contributions are accepted under GPL-3.0 (see [LICENSE](LICENSE)).
Copyright © 2026 JMW Software and Jamware Records.
