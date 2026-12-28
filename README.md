# Dash Review

English · [Русский](README.ru.md)

You handed a task to an AI coding agent. Dash Review shows **what was agreed and what was actually done**: a narrated walkthrough of the task and the code in your browser, questions to the agent straight from a line of code, and a verdict for every criterion. Everything runs on your machine; your code is not sent anywhere.

![Summary: the status of every criterion](docs/images/summary-en.png)

## Try it in a minute

You need Node.js 22 or newer and Git.

```bash
npm install -g github:iArtem88/Dash-review
dash-review demo
```

The second command builds a sample walkthrough and opens it in the browser: a task with three criteria, five changed files, and a test report in which one test fails. Press Space, switch between Task, Result and Summary at the top.

![Result: the explanation next to the code](docs/images/result-en.png)

## Connect your agent

```bash
dash-review setup claude     # or: dash-review setup codex
```

Then, in Claude Code, in the root of your project:

```text
/dash-review Show the task before development
/dash-review Show the task and the result. Wait for questions
```

The agent replies with a local link. In the walkthrough you can listen to the narration, see the code before, after and compared, open other files, click a line number and ask a question — "Send to agent" passes it to your conversation and the answer appears under the question. In Codex, ask in words: "Show the task and the result with dash-review". Any agent that can use MCP servers will do: [how to connect](docs/claude-code.md).

Without an agent, from the root of a project — a quick summary of the last commit:

```bash
dash-review auto --open
```

`dash-review` without arguments says what to start with; `dash-review doctor` says what is missing.

## What you get

* **Task.** The agreed criteria, tied to the places in the code where they will be solved.
* **Result.** Chapters that explain each decision next to the code: before, after, compared. The author is your agent; Dash Review checks that the named files, lines and declarations exist in the given revisions.
* **Summary.** For every criterion: confirmed by a test, not verified, partly done, differs from the task, check failed, or not shown. Separately: changes outside the agreed criteria and changed files the walkthrough says nothing about. The statuses are computed by the engine from explicit rules, without a language model.
* **Your decision.** Accept each criterion or send it back with a note; copy the summary as Markdown for a merge request, or send it to the agent. After a rework you see what changed since last time, and your earlier decisions stay where the status is the same.
* **Honest criteria.** A task shown before development is remembered by the engine: if the result comes with different criteria, the summary says what was added, removed and reworded.
* **Questions.** A discussion is tied to a line and a chapter. The agent answers in the same window.
* **Voice.** Local speech synthesis for English, Russian and Ukrainian: `dash-review setup voice --lang en|ru|uk`. Without a voice there are captions.
* **One file.** A walkthrough is a self-contained HTML file: it opens with a double click, with no server and no internet. The library of walkthroughs: `dash-review serve`.

The interface and the messages are in English, Russian and Ukrainian; the language is chosen automatically and can be switched in the settings.

## Running in Docker

The whole engine can live in a container: the project is mounted read-only, and only a thin launcher and the data directory stay on the machine.

```bash
dash-review setup docker        # downloads the engine image and turns this mode on
dash-review setup docker --off  # back to running without Docker
```

On Windows the engine always runs this way.

## Good to know

* **A walkthrough file contains private data**: the full text of the selected files and the names of the others. Do not send it outside your team.
* Environment files and keys are never shown; every refusal names the path and the reason.
* Dash Review does not run your project or its tests and does not call language models. Test results come only from a report you pass in (JUnit from PHPUnit and Codeception, or its own JSON); it does not vouch for the report's authenticity.
* Code is highlighted for PHP, JS/TS, Vue, Python, Go, Java, Rust, C/C++ and about thirty more languages; a declaration can be found by name in the first nine; other files are shown as plain text with line numbers.
* The service is meant for one local user and listens on this computer only.

## Documentation

The detailed documentation is in Russian: [quick start](docs/quickstart.md) · [guide for the agent](examples/agent.md) · [automatic summary and file filters](docs/automatic.md) · [checks and the summary rules](docs/evidence.md) · [narration](docs/narration.md) · [Claude Code and other agents](docs/claude-code.md) · [Codex](examples/agent-integrations/codex.md) · [Docker](docs/deployment.md) · [story format](schema/dashboard-v1.json) · [changelog](CHANGELOG.md)

## Development

```bash
npm ci --ignore-scripts
npm test
npm run test:browser   # and test:library, test:capture, test:bridge, test:transport — Google Chrome is required
```

Sources are in `src/`, `web/` and `schema/`. Licence: GPL-3.0. Before 0.7.0 the project was called DevReplay; the old command and the `DEVREPLAY_*` variables still work.
