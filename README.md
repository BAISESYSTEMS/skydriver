<p align="center"><img src="assets/icon.svg" width="96" alt=""></p>
<h1 align="center">Skydriver</h1>
<p align="center">Tell your computer what to do. Type or say a task, and Skydriver opens apps, clicks and types for you.</p>
<p align="center"><a href="https://skydriver.pau1.cloud">Website</a> · <a href="https://github.com/BAISESYSTEMS/skydriver/releases/latest">Download for Windows</a> · <a href="CONTRIBUTING.md">Contribute</a> · <a href="https://skydriver.pau1.cloud/de/">Deutsch</a></p>

[![Skydriver finds a cabin with a sauna, asks before it clicks Reserve and confirms the booking](docs/demo/skydriver.gif)](https://skydriver.pau1.cloud/demo/skydriver-en.mp4)

**[Watch the whole film](https://skydriver.pau1.cloud/demo/skydriver-en.mp4)** (40 seconds, subtitles, no sound). It is staged: the desktop, website, answers and timing are simulated. The Skydriver bar and windows are the app's own.

Skydriver is a free desktop assistant for Windows. It works with your ChatGPT plan, an API key or a model on your own computer. There is no Skydriver account and no Skydriver server.

It is built on [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and contributors. The desktop control, the safety checks and most connections come from there. If you use a Mac or Linux, or want a signed download, get Opensky.

![The Skydriver bar with the connection and design settings](docs/screenshots/overview.png)

## Download

| System | File |
| --- | --- |
| Windows 10 or 11, 64-bit | [Skydriver-0.8.0-Setup.exe](https://github.com/BAISESYSTEMS/skydriver/releases/download/v0.8.0/Skydriver-0.8.0-Setup.exe) (388 MB, about 1 GB installed) |

**The installer is not signed.** SmartScreen shows a warning. Smart App Control on Windows 11 can block the file completely. Compare its SHA-256 value with `SHA256SUMS` on the [release page](https://github.com/BAISESYSTEMS/skydriver/releases/latest) before you run it:

```powershell
Get-FileHash .\Skydriver-0.8.0-Setup.exe
```

Setup installs Skydriver for your Windows account and needs no administrator rights. It includes the Codex program for ChatGPT and Whisper for speech. Updates are manual: download the new installer and run it.

This is an early release. The automated tests pass, but so far it has only been installed on the PC it was built on. Please [report what breaks](https://github.com/BAISESYSTEMS/skydriver/issues/new?template=bug.yml).

## Try it

1. Open Skydriver with <kbd>Ctrl</kbd> + <kbd>Space</kbd> and choose **Skip for now**.
2. Type `label Hello` and press Enter. A label appears on your screen. This needs no account and no model.
3. Type `show numbers`, then `click 2`. Skydriver shows you the target and asks before it clicks.
4. Open the settings, choose a connection and ask for something in your own words.

Press <kbd>Esc</kbd> to stop. Moving the mouse back and forth quickly four times also stops it. [All built-in commands](docs/commands.md)

## Connections

| Connection | What you need |
| --- | --- |
| ChatGPT subscription | Your ChatGPT account. Codex is included. |
| Claude subscription | [Claude Code](https://code.claude.com/docs/en/setup), installed and signed in by you. [Read this first](#using-a-claude-plan). |
| Claude API, OpenAI API, Gemini Live, OpenRouter, TrustedRouter, Vercel AI Gateway, DeepSeek | Your own API key |
| OpenAI-compatible API | The address of your server |
| Ollama, MonstarX Studio, MiniCPM Live | A model on your computer. [Opensky's setup guide](https://github.com/saadkamal/opensky/blob/main/docs/local.md) applies here too. |

You can paste keys in the settings or set them as environment variables such as `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`.

### Using a Claude plan

Skydriver starts the Claude Code you installed and talks to it. It never reads or stores your Claude sign-in. Two things to know before you choose it:

- **The terms are a grey area.** Anthropic [doesn't permit](https://code.claude.com/docs/en/legal-and-compliance) third-party developers to route requests through people's Claude plans on their behalf, and tells developers to use API keys. The page doesn't say whether an app that starts your own unmodified Claude Code falls under that. If you want to be sure, use **Claude API** with a key.
- **It can break.** The connection uses a control protocol that Anthropic doesn't document for Claude Code. If an update changes it, the task pauses with a message.

## What Skydriver adds to Opensky 0.8.0

- **Claude.** A connection through Claude Code and one through the Claude API.
- **Codex and Whisper included.** No separate setup for ChatGPT or speech. Whisper starts when you need it and only listens on your own computer.
- **German.** The whole interface, plus commands like `zeige Nummern` and `klick 2`.
- **Token counter and budget.** The bar shows what a task has used. At the limit, 200,000 tokens by default, the task pauses before the next action.
- **Pause and continue.** Stop a task, look at it, and let it carry on from the current screen. This works until you quit the app.
- **Several jobs at once.** Skydriver can start several apps together and, with ChatGPT, hand research to separate helpers. If you choose **Never ask** and share control names, it can also work in supported background windows.
- **New settings and nine colour themes.** Or pick two colours and make your own gradient.

![The design page in ten colours](docs/screenshots/themes.png)

## Before you let it act

- **Your provider sees your screen.** For tasks that need a model, Skydriver sends screenshots to the provider you chose. Close private windows first, or use a local model.
- **It can be wrong.** A model can misread a button or follow instructions hidden in a web page. New installations ask before every click, text entry and most shortcuts. You can loosen that under **Control**, at your own risk.
- **Stop can't undo.** A click that already reached an app stays done.

[Security and privacy in detail](SECURITY.md) · [What API usage can cost](docs/costs.md)

## Contribute

Everyone is welcome, with code or without. These would help most right now:

- Install it on your PC and tell us what happened
- Build and test it on a Mac or on Linux
- Help us get the installer signed
- Add a language
- Try to make it act without permission, and [tell us privately](https://github.com/BAISESYSTEMS/skydriver/security/advisories/new)
- Propose layouts, icons and themes

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to start. Improvements that would help Opensky too are best sent [there](https://github.com/saadkamal/opensky), and we'll pick them up from its releases.

## Run from source

You need Node.js 24 on Windows.

```sh
git clone https://github.com/BAISESYSTEMS/skydriver.git
cd skydriver
npm ci
npm run check
npm run tools:windows
npm start -- --routine
```

`npm run tools:windows` downloads Codex and Whisper with fixed checksums and builds the small Windows helper. `--routine` turns on Skydriver's own features when you run from source and skips confirmations until you choose an approval mode, so set **Action approval** first. `npm run dist:windows` builds the installer.

## Credits and license

[MIT license](LICENSE). Copyright (c) 2026 Saad Kamal and Opensky contributors. The Git history keeps every Opensky commit up to version 0.8.0. The installer also contains Codex CLI and whisper.cpp, listed in [THIRD-PARTY.txt](THIRD-PARTY.txt).

Skydriver is an independent project. It isn't affiliated with or endorsed by OpenAI, Anthropic or the Opensky maintainers.
