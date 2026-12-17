# Contributing to Skydriver

Thanks for being here. You don't need to write code to help. A clear report from a PC we don't have is worth a lot.

## Where help is needed

| Task | Where to start |
| --- | --- |
| Install it and report what happened | [Bug report](https://github.com/BAISESYSTEMS/skydriver/issues/new?template=bug.yml). Screen size, scaling and number of displays matter most. |
| Mac and Linux builds | The `mac` and `linux` sections in [package.json](package.json). [prepare-windows.js](scripts/prepare-windows.js) shows which tools the Windows build adds. |
| A signed installer | Open an issue if you know a certificate program for open-source projects. |
| A new language | Copy [i18n-de.js](app/i18n-de.js), translate it and register it in [i18n.js](app/i18n.js). |
| Colour themes | Add two colours to [theme.js](app/theme.js). The tests check that text stays readable. |
| Approval rules | [guard.js](app/controls/guard.js). Report a way around them [privately](https://github.com/BAISESYSTEMS/skydriver/security/advisories/new). |

Comment on an issue before starting something big, so two people don't build the same thing. Anything that would also help Opensky is best sent [to Opensky](https://github.com/saadkamal/opensky/blob/main/CONTRIBUTING.md). We pick it up from its releases.

## Run a local copy

Fork the repository, clone your fork and use Node.js 24:

```sh
npm ci
npm run check
npm run tools:windows
npm start -- --routine
```

`npm run check` runs the formatter and the tests. They need no network, account or model. `npm run smoke` opens real windows in an isolated profile with a simulated screen. `--routine` turns on Skydriver's own features when you run from source. In that mode nothing asks for confirmation until you set **Action approval**.

Some scripts contact providers and can cost money or use up your plan: `test:chatgpt`, `test:gemini`. Run them only on purpose.

## Find your way around

| Area | Files |
| --- | --- |
| Commands and the tool the models use | [commands.js](app/commands.js), [parallel.js](app/parallel.js) |
| Windows, interruption and running actions | [main.js](app/main.js), [task-state.js](app/task-state.js), [agent-turn.js](app/agent-turn.js) |
| Claude | [claude-code.js](app/claude-code.js) for the plan, [claude.js](app/claude.js) for the API |
| ChatGPT and other models | [codex.js](app/codex.js), [gemini.js](app/gemini.js), [realtime.js](app/realtime.js), [openrouter.js](app/openrouter.js), [local-vision.js](app/local-vision.js) |
| Bundled Codex and Whisper | [bundled.js](app/bundled.js), [whisper-server.js](app/whisper-server.js) |
| Token counter and budget | [usage.js](app/usage.js) |
| Bar, settings and themes | [bar.js](app/bar.js), [setup.js](app/setup.js), [theme.js](app/theme.js), [setup-theme.js](app/setup-theme.js) |

The source texts still say Opensky. [i18n.js](app/i18n.js) puts in the Skydriver name when they are shown, which keeps merging new Opensky versions simple.

## Before you open a pull request

- Say what changes for users, which system you tried it on and what you couldn't test.
- Add a test for a bug fix. Use made-up data, simulated connections and no real keys or screenshots.
- Keep approvals at least as strict as they are. Check the whole batch before acting on the desktop, and check for cancellation after every wait.
- Keep keys in the main process. Never pass text from a model to a shell.
- Run `npx prettier --write app scripts test package.json` and `npm run check`.

## Build the installer

`npm run dist:windows` downloads the pinned tools, builds the helper and writes `dist/Skydriver-<version>-Setup.exe`. The Microsoft runtime files come from the Windows folder of the PC that builds it. Build from a clean checkout and don't commit `dist`.

Contributions are accepted under the [MIT license](LICENSE).
