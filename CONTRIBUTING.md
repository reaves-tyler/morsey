# Contributing to Morsey

Thanks for helping! Bug reports, fixes and new features are all welcome.

## Before you start

- **Small fix?** Go straight to a pull request.
- **New feature or behaviour change?** Open an issue first, so we can agree on it before you spend time.
- **New key, paddle or USB adapter?** Open an issue saying what the device is and what the computer sees when you press it (a keyboard key, a mouse button, a serial port…).

## Setup

You need Node 26 (the current LTS) and [pnpm](https://pnpm.io/). npm and yarn are not used here.

```bash
pnpm install
pnpm dev                    # http://localhost:3000
```

[`CLAUDE.md`](CLAUDE.md) describes how the code is laid out and why. Read its **Domain rules** before changing anything about Morse timing, the Koch order or the character map: some things that look like bugs are deliberate.

## Before you open a pull request

These are the checks that must pass before a merge:

```bash
pnpm test
pnpm run bench --check      # the decoder copies at least as well as before
pnpm exec nuxt typecheck
pnpm run generate
pnpm run test:browser       # opens the build from the line above in headless Chromium and Firefox
```

The browser tests need Playwright's browsers once: `pnpm exec playwright-core install --only-shell chromium firefox`.

- Add or update tests for behaviour you change. Keyer and decoder logic is plain TypeScript in `app/utils/` with tests in `tests/`. Something that only breaks on the page (a button, a readout, saved state) belongs in `tests/browser/`.
- If you change the stream decoder, run `pnpm run bench` before and after and include both results.
- Try your change in a browser, and say which one. If it involves hardware, say what you tested with and what you could not test.
- Update the docs that describe what you changed.

## Pull requests

- Work on a branch in your fork and open the pull request against `main`.
- Keep it to one topic. Two unrelated changes are easier to review as two pull requests.
- Leave **Allow edits by maintainers** ticked, so small fixes can be pushed to your branch.
- The first time you contribute, the checks wait for a maintainer to start them.
- A maintainer has to approve it before it can be merged. Pushing more commits after that needs a fresh approval.
- Your commits are merged as they are, under your name, so give them messages that say what changed and why. Merging deploys to [morsey.net](https://morsey.net/) straight away.

## License

Morsey is licensed under [AGPL-3.0-or-later](LICENSE). By contributing, you agree that your contribution is licensed under the same terms.
