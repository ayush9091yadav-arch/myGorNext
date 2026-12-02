# Login design fidelity

These shots compare the built login with the chosen design, `docs/design/login.html` (direction F). Each run writes its files to `docs/design/fidelity/<date>/`, and a person reviews them and writes `verdict.md` in that folder.

## What it does

The spec lives at `apps/web/e2e/login-fidelity.spec.ts`.

1. It builds and serves the web app with `vite preview` (`--mode check`), and mocks every `/v1` call in the browser. No test reaches a server.
2. It opens the design file with `?ui=0&shot=1&hold=1&state=<state>`.
3. It shoots each state at 390, 360 and 1440 wide, plus a notch run at 390. The states are phone, phone-ready, code, code-wrong, not-registered, locked, done and privacy.
4. For each state it writes `<state>-<width>-built.png`, `-design.png` and `-side-by-side.png`.
5. It records `motion-390` and `motion-1440` videos of the flow, from the number step to done.

## Run it

The host has no Chromium, so the spec runs in the Playwright image `mcr.microsoft.com/playwright:v1.49.1-noble`:

```sh
pnpm --filter @mygronext/web fidelity:docker            # all web states
FIDELITY_DATE=2026-11-18 pnpm --filter @mygronext/web fidelity:docker
```

If your machine has Playwright browsers installed, `pnpm --filter @mygronext/web fidelity` runs the same spec without docker.

`FIDELITY_DATE` sets the output folder. It defaults to today.

## The app (web export)

The mobile login can be shot through Expo's web export, at 390 only:

```sh
cd apps/mobile
API_BASE_URL=http://127.0.0.1:4182 npx expo export --platform web --dev --output-dir /tmp/mobile-web
python3 -m http.server 4183 --directory /tmp/mobile-web &
cd ../web
FIDELITY_MOBILE_URL=http://127.0.0.1:4183/ bash e2e/run-in-docker.sh -g mobile
```

- `--dev` keeps the security check in its test mode.
- `4182` is a placeholder API address that the spec's mock answers.
- The shots are named `<state>-390-app.png` and `<state>-390-app-side-by-side.png`.

## Review

Open each side-by-side picture. Every difference must be either fixed in the app or written in `verdict.md` with its reason. The accepted differences are listed in `docs/design/login-values.md`.
