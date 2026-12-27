# Proofline Lens

See, above each Playwright test, how many broken APIs it noticed.

[Proofline](https://github.com/munna7862/proofline) breaks each API your Playwright tests depend on (server error, network failure, empty result, wrong numbers, missing text) and re-runs only the tests that call it. This extension shows the result where you write the tests: what each test caught, with one click to watch a fault it missed.

![A Playwright test file in VS Code. Above its three tests: "Proofline: caught 5 of 8 faults", "caught 10 of 12 faults" and, with a warning sign, "caught 0 of 8 faults", each followed by "Replay one it missed"](https://raw.githubusercontent.com/munna7862/proofline/main/docs/images/vscode-lens.png)

## Set up

You need Node.js 22.18 or newer and a Playwright project with [`proofline-pw`](https://www.npmjs.com/package/proofline-pw) (`npm i -D proofline-pw`; its page shows the one import and one reporter line to change). Then run a scan in that project:

```bash
npx proofline scan
```

Open a test file, and the numbers are there. They update after every scan.

## What it shows

- **Proofline: caught 3 of 5 faults.** Five faults reached this test, and it failed for three of them. Click it to open the report. A warning sign means it caught fewer than half.
- **Replay one it missed.** Runs that fault again in a headed browser, so you can watch the test stay green while the app is broken.
- **Proofline: scan is older than this file.** The file changed since the scan. Lines may have moved, so the numbers are hidden until you scan again.
- **(3 tests on this line)** appears for a loop, or a test that runs in several Playwright projects. Each fault counts once, and it is caught when at least one of those tests failed.

A test without a line above it received no fault that counts. Most often it calls no API, or its faults changed nothing on the page. The scan may also have left it out: a failing or flaky test, an excluded endpoint, or the scan's limit on faults (`--max-mutants`, `--budget`). The scan's output and the report say more.

**Proofline: Open report** in the Command Palette opens the HTML report nearest to the open file.

## Good to know

- It reads only the files `proofline scan` writes to `.proofline/` in your project. Nothing is sent anywhere.
- It looks for `.proofline/` in the folders above the test file, up to the folder you opened. A scan written elsewhere with `PROOFLINE_DIR` is not found, and neither is one that ran in a folder beside the tests.
- It stays off until you trust the workspace, because a replay runs the project's own tests.
- On a remote machine, in WSL or in a container, replaying needs a display there, and the report cannot be opened from VS Code directly: the extension tells you where the file is.
- On Windows, a replay runs in PowerShell, cmd or Git Bash. It cannot run when the default terminal is a WSL shell.

Questions and bugs: [GitHub issues](https://github.com/munna7862/proofline/issues). License: MIT.
