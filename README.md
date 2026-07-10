# Luna — a privacy-first, local AI desktop assistant

Luna is an Electron desktop app that runs a local LLM (via [Ollama](https://ollama.com)) on your
own machine. Chat, memory, notes, to-dos, reminders, file search, app launching, downloads
organizing, and document summarization all run without a cloud API key.

## Why this stack

- **Electron** — one codebase, packages to a real `.exe` (Windows/NSIS) and `.dmg` (macOS). Fastest
  path to a working, installable prototype within a hackathon timeline.
- **Ollama** — the simplest local-inference runtime to integrate with (one HTTP endpoint,
  `localhost:11434`, streaming built in), and it manages GGUF quantized models for you.
- **better-sqlite3** — synchronous, zero-config local storage for memory/notes/todos/reminders/logs.
  No server, no network, fits the privacy-first premise.
- **pdf-parse** — lightweight local PDF text extraction for the summarizer, no cloud OCR needed.

## Model choice

Luna's setup wizard reads the machine's total RAM (`os.totalmem()`) and recommends a model:

| Model | Size | Suggested min RAM | Why |
|---|---|---|---|
| `qwen2.5:7b-instruct` | 7B | 8 GB | Best quality/speed balance for chat + summarization; strong multilingual support (useful given Hindi/Marathi are options in setup) |
| `qwen2.5:3b-instruct` | 3B | 6 GB | Same family, lighter, still solid instruction following |
| `llama3.2:3b` | 3B | 6 GB | Fast, well-rounded fallback |
| `gemma2:2b` | 2B | 4 GB | Smallest option for low-end hardware |

All are Apache/permissive-licensed, ship as GGUF via Ollama, and run acceptably on consumer CPUs
(no GPU required, though one helps). The user can override the suggestion and switch models later
in Settings.

## Running it locally (development)

```bash
# 1. Install Ollama and pull a model (do this once)
#    https://ollama.com/download
ollama pull qwen2.5:7b-instruct   # or qwen2.5:3b-instruct / llama3.2:3b / gemma2:2b
ollama serve                       # usually runs automatically after install

# 2. Install app dependencies
cd luna-desktop
npm install

# 3. Run
npm start
```

better-sqlite3 is a native module — if `npm install` complains about build tools, install your
platform's build essentials (Windows: `npm install --global windows-build-tools` or Visual Studio
Build Tools with the "Desktop development with C++" workload; macOS: Xcode Command Line Tools via
`xcode-select --install`).

## Packaging into a distributable app

```bash
# Windows -> produces .exe / NSIS installer in dist/
npm run dist:win

# macOS -> produces .dmg in dist/
npm run dist:mac
```

`electron-builder` needs to run on (or cross-compile for) the target OS — build the Windows
installer on Windows, and the macOS one on a Mac, for the most reliable result.

Add `build/icon.ico` (Windows) and `build/icon.icns` (macOS) if you want a custom app icon;
otherwise electron-builder falls back to a default one.

## What's implemented

- Onboarding (welcome → name/assistant name → theme/language → model pick, RAM-aware suggestion)
- Streaming chat against a local Ollama model, with system-prompt personalization (name,
  personality, response length, language, and known memories)
- Local-only memory: say "remember that…" in chat, or add/remove entries in the Memory panel
- Desktop tasks, routed by a lightweight intent parser before falling back to the LLM:
  - notes, to-dos, reminders (with real due-time notifications)
  - "open spotify / notepad / calculator / chrome / vscode…" (cross-platform app map)
  - "open browser to <url>" / a pasted URL — opens in the default browser
  - "draft an email about…" — the local model writes the body, then Luna opens it in your
    default mail client via a `mailto:` link (Email integration)
  - "schedule an event: …" — writes a real `.ics` file and opens it in your default calendar
    app so you can confirm/adjust the time (Calendar integration)
  - "rename <file> to <new name>" — finds a matching file and renames it
  - "find my resume" / "search for…" (searches Documents, Downloads, Desktop)
  - "organize my downloads" (sorts Downloads by file type)
  - document summarization (PDF/.txt/.md) via the local model
- **Permission-gated actions**: opening apps/URLs, sending mail, creating calendar events,
  renaming files, and organizing Downloads all show a native "Allow / Deny" prompt before Luna
  acts — nothing outside chat/notes/memory happens silently
- Privacy dashboard: every permission request (granted or denied), file read, and search is
  logged locally and visible to the user; one-click "delete all local data"
- Settings panel to change assistant name, theme, personality, response length, and model anytime

## Deliberately out of scope (documented, not built)

Voice (STT/TTS/wake word) and smart-device/IoT integration are marked optional/bonus in the brief
and were left out to keep the core experience (chat, memory, automation, privacy) solid within the
time available. Both would hang off the same IPC pattern used elsewhere in `main.js` if extended.

Contacts integration (from the "Desktop Integrations" list) is also left out — there's no safe,
dependency-free cross-platform way to read the OS contacts store from Electron without an extra
native module, and it's the lowest-value integration of the set listed. Calendar, Email, Browser,
and local Files are all implemented.

Note: calendar events and reminders use a fixed demo default (event starts ~1 hour out) rather
than full natural-language date/time parsing — the person confirms/adjusts the exact time in their
calendar app or the Reminders panel. Wiring in a proper date parser (e.g. `chrono-node`) is a small
follow-up if that precision matters for the demo.

## Project structure

```
luna-desktop/
  main.js         Electron main process: SQLite, Ollama HTTP calls, intent routing, IPC handlers
  preload.js      contextBridge — safe API surface exposed to the renderer
  package.json    scripts + electron-builder config
  src/
    index.html    all views (welcome, setup, chat, tasks, memory, privacy, settings)
    style.css     design system
    app.js        renderer logic / view state
```
