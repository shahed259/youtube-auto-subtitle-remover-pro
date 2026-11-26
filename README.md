# YouTube Auto-Subtitle Bulk Remover Pro

A Chrome side panel for inventorying a channel's subtitle tracks and planning the removal of all of them.

**Status: audit-only.** Nothing here can change YouTube, and live channels are not read. On an offline
demo channel of 2,500 invented videos it classifies subtitles, runs resumable audits, rehearses removal,
and exports reports. Bulk removal is blocked by platform rules
that code cannot solve, explained in [docs/FEASIBILITY.md](docs/FEASIBILITY.md).

## Requirements

Node.js 22.22.2 or newer (developed on 24), Chrome 120 or newer, Windows or macOS.

## Build

```sh
npm ci
npm run build
```

## Load in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this project's `dist` folder.
4. Pin the extension, then click its icon to open the side panel.
5. Click **Load demo data**, then **Audit 2,500 videos**. Open a video to see why each track was
   classified the way it was.
6. Optional: in **Jobs**, approve and start a simulated removal. In **Reports**, export CSV or JSON.

**Overview → Open work list** is for real videos, by hand: bring your own list, open each page, note what you see. It
reads the tab's address only and can change nothing.

In the demo, 8 videos are built to fail every inspection, and a few simulated removals are built to be
refused or lose their reply, so you can see how problems are handled.

**Overview → Open diagnostics** shows what is and is not verified, guides you through recording what you see in Studio
without reading it, cleans screenshots on your device, and checks stored data.

After rebuilding, click the reload icon on the extension's card, then reload any open YouTube Studio tab:
Chrome does not add the extension to tabs that were already open. Tests build into `test-dist` and leave
`dist` alone.

## Test

```sh
npm run e2e:install   # once; downloads Chromium into node_modules
npm run verify        # types, lint, formatting, unit tests, build, security audit, browser tests
npm run perf          # 10,000-video measurements in a real browser (a few minutes)
```

## Documentation

[Feasibility](docs/FEASIBILITY.md) · [Architecture](docs/ARCHITECTURE.md) ·
[Plan](docs/IMPLEMENTATION_PLAN.md) · [Studio evidence](docs/STUDIO_EVIDENCE.md) · [Studio test plan](docs/STUDIO_TEST_PLAN.md) · [Progress](docs/PROGRESS.md) · [Security](docs/SECURITY.md)

Not affiliated with or endorsed by YouTube or Google.
