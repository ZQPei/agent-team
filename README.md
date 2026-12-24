# Agent Team

A self-hosted panel for running a team of coding agents. Each project has a
long-lived **lead** you plan the work with; when you decide on something, the
lead starts **workers** in the repository or a git worktree, and every one of
them is a conversation you can open and join — from a browser, or from a phone
where the panel installs as a home-screen app.

It drives the agent CLIs you already have: **Claude** through
`@anthropic-ai/claude-agent-sdk` and **Codex** through `codex app-server`,
and **Cursor** through the signed-in local CLI's Agent Client Protocol (ACP)
when `AGENT_TEAM_CURSOR_EXECUTABLE` is set. Other installations use `@cursor/sdk`.
There is no model of its own here; this is the orchestration and the UI around
them.

## How the team works

- **Projects and leads** — click **+** beside **Workspaces** to create a
  project with its own lead, objectives, issues and notes. Several projects can
  use the same folder. Click **+** next to a project to add a session to that
  specific project. The lead can also start workers on request. Files, Git
  branches and staged changes are shared in the same checkout. Use separate
  worktrees for concurrent edits.
- **Auto Lead** is off by default. Enable it in a project's **Board →
  Objectives** to let the lead work on all current and future active goals.
  The switch is saved per project and applies even when the browser is closed.
  Use **New Objective** to draft a goal. Use `later` for plans that should wait.
  The lead decomposes goals, assigns up to three tasks at a time to isolated
  workers and checks evidence before accepting each report. Corrections go
  back to the same worker up to twice. If a worker cannot call `finish_task`,
  the panel relays its reply. The lead can submit the result for review once
  the worker is idle and must still verify it separately. A user stop or takeover
  prevents this fallback. Completed goals retain their verification
  summary. Missing dependencies and unresolved decisions block dispatch.
  Check the lead chat for questions and answer there. After one reminder with
  no board progress the scheduler waits for a change. Switching off stops new
  assignments and leaves already assigned work running. Stop individual workers
  in their sessions if needed. Archiving a project turns automation off.
- **Cursor permissions** — choose a mode under Auto Lead on the project's
  Objectives board. It applies to the next Cursor CLI turn for every lead and
  worker, even when two projects share a folder. Restricted uses your existing
  CLI settings. Development (default) allows selected inspection commands,
  Git status/diff/log, npm tests, checks, builds, UI publishing and the
  agent's panel MCP tools. It preserves explicit denials.
  Only use Development for trusted code, since npm scripts execute project
  code with your account's access. Full trust requires confirmation and uses
  `--force`. These modes do not isolate files or change Codex, Cursor SDK,
  or global CLI permissions.
- **Cursor approvals** — when Cursor asks for permission, the browser shows
  the project, session, agent, working folder and operation. Choose **Allow once**
  or **Reject**. Refreshing the page restores pending requests. Unanswered
  requests expire after ten minutes. Stopping the turn cancels them.
- **Cursor history** — on first use, Agent Team copies a CLI chat with SQLite
  backup into `agent-team-acp/<session-id>` under Cursor's configuration directory.
  It verifies the copy and checks for replay before sending the new message.
  The original CLI chat remains unchanged. Future turns use the ACP copy.
  Back up this directory together with Agent Team's data. The import depends on
  Cursor's local database format (tested with CLI 2026.12.15-99da7c2).
- **Agent names** — agents in the lead session display `[Lead]`. Worker
  sessions are numbered from `[Worker-0]` within each project, including
  manually created sessions. Default names combine the model code and a
  stable number within the session, such as `Neon-01`, `Astra-02`, `Carbon-03`.
  Switching models updates the code and preserves the number. Custom names
  stay unchanged. Use `@Astra-02`, `@02` or `@#2` to address the second agent.
  Removing agents never recycles numbers. The first agent starts as Main.
  Choose a different Main in the session’s agent menu to change the default
  recipient.
- **Autonomous workers** — a worker decides what it can itself and asks you,
  in its own session, what is yours to decide; the sidebar marks it
  "your turn". When the task is done it reports to the lead with
  `finish_task`; `report_progress` is only for news that changes the lead's
  plans. In manual mode the lead steps back after assigning work.
- **Isolated workers** — for one self-contained task the lead can start a
  worker that sees its own task and nothing else of the project: only
  `report_progress`, `finish_task` and `current_task`, no board, notes,
  issues, history or other sessions. Tagged "isolated" in the sidebar.
- **An objectives board** — objectives with tasks, decisions and dependencies,
  kept current by the workers as they go and read by the lead to talk things
  over with you. A list by area and a dependency graph; each objective is a
  TOML file under `.agent-team/projects/`, editable by hand, with the
  project's notes beside it.
- **A shared, searchable history** — every message, thinking block, tool call
  (input, output and how long it ran) and subagent run of every session is
  stored in `history.db`. Leads and workers search it like grep
  (`search_history`, `read_entry`, `read_session`) and query it with
  read-only SQL (`query_history`): counts, grouping, one tool's calls across
  sessions.
- **Across projects** — leads message each other's projects
  (`list_projects`, `message_project`).
- **Surviving restarts and limits** — a turn a server restart cut off is
  carried on by the panel itself; a turn stopped by the five-hour limit is
  retried after the window resets; a weekly limit on the default account
  fails over to another configured account.
- Leads and workers write to you in Simplified Chinese (code, identifiers
  and commits stay English); the instruction is in
  `service/src/project/tools.ts`.

## The panel

- **Workspaces** — a folder plus the agents working in it, project or not.
  Each agent keeps a separate session, so two agents in the same repo do not
  share context.
- **A transcript that shows the work**, not just the answer: thinking blocks,
  tool calls with their run times, subagent and background-task cards, and a
  per-message row with effort level and context usage. Long histories page
  in lazily.
- **Side panels**, floating or pinned beside the chat:
  - _Agents_ — from a lead, every session of the project in a two-line card
    to unfold; from any other session, that session alone: its agents'
    models and context, background tasks and wake-ups, and the buttons to
    stop them.
  - _Files_ — browse the workspace tree and open files mentioned in replies.
    Click **±** to see changes. If the workspace is outside Git, the view
    groups changes by repository. It searches subdirectories for checkouts
    and worktrees, skips hidden folders, symlinks, common dependency and
    build directories, and stops at each checkout. **All repositories**
    includes newly discovered repositories. To narrow the view for just
    this project, click **All repositories**, select repositories, then
    click **Apply**. Only repositories with changes in the current scope
    appear in the tree.
  - _Objectives_ — the project's board.
- **Run state per agent** — idle, working, waiting on background work, or
  sleeping until a scheduled wake-up. The context figure is the size of the
  turn's last request against the model's window (Cursor reports none), not
  a running total. A message to a working Codex agent goes into its running
  turn.
- **Slash commands** handled by the panel itself, on top of whatever the
  Claude CLI offers: `/effort <level>`, `/fast [on|off]` (Claude fast mode /
  Codex priority tier / a Cursor model's `fast` parameter), `/goal <objective>` (Codex goals: the agent keeps
  working toward it across turns; `/goal clear` ends it), `/context`,
  `/usage`. The CLI's own command list is remembered across restarts.
- **Scheduled wake-ups** — an agent can put itself to sleep and come back
  later; the banner says what it is waiting for and when it returns.
- **Git awareness** — branch, dirty count and open PRs per folder.
- **Search** across every workspace's messages from the sidebar.
- **Mobile-first UI** — installable PWA, safe-area aware, composer pinned above
  the keyboard. Coming back from the background re-syncs the open transcript
  and replaces a socket the phone silently dropped, so a turn that finished
  while the screen was off shows as finished. One bundled font (Sarasa Mono
  SC) for Latin and Chinese, so both line up the same on every device.
- **Housekeeping** — workspaces idle past `archive_after_days` are archived:
  history leaves memory (still on disk) and idle CLI processes shut down.
  Sending a message restores them.

## Requirements

- Node.js 26+ (the history is stored with `node:sqlite`)
- [`claude`](https://docs.claude.com/en/docs/claude-code/overview) on `PATH`, if
  you use Claude
- A [Codex](https://developers.openai.com/codex/cli) login, if you use Codex
  (`npx codex login` in the repository runs the bundled CLI)
- For Cursor ACP, sign in to Cursor CLI and set `AGENT_TEAM_CURSOR_EXECUTABLE`
  to the absolute path of `cursor-agent` in the service environment.
  SDK installations use a Cursor API key (`[cursor]` below).

Codex runs as the binary of the `@openai/codex` version pinned in
`service/package.json`, not a `codex` on your `PATH`: bump it there when new
model ids are rejected.

[pixi](https://pixi.sh) is used for the Node toolchain but is optional; plain
`npm` works too.

## Getting started

```bash
git clone https://github.com/16bit-ykiko/agent-team.git
cd agent-team
npm install

cp config.example.toml config.toml
$EDITOR config.toml          # see "Configuration" below

npm run build                # service, then publish the UI
node dist/server.js          # http://localhost:9800
```

With pixi, `pixi run serve` builds and starts in one step.

### Development

```bash
npm run dev:ui               # loopback Vite with HMR
npm run build:ui             # publish to this checkout's dist/webview
npm run preview:ui           # publish this checkout as a preview
npm run preview:ui -- ../feature  # publish a registered worktree with its own dependencies
npm run check                # tsc (strict) + ESLint + prettier, zero tolerance
npm test                     # service + webview (vitest)
npm run fmt                  # prettier
```

After the first backend upgrade, the running server picks up UI publications
without restarting. The sidebar's **UI Previews** picker switches between
production and published Git worktrees on the same port. Publish only trusted
code. Previews share the production origin, authentication and live workspace
data. A preview lives under `/preview/<id>/` and keeps its own releases in
`dist/webview-preview`. Forward WebSocket upgrades throughout the application
prefix, including `/ws` and nested preview sockets. Without authentication,
preview access is limited to direct loopback connections.

Vite listens on `http://127.0.0.1:5173` and proxies login, API requests,
uploads and the application socket to `127.0.0.1:${AGENT_TEAM_PORT:-9800}`.
Use the same hostname for login and development. For remote work, forward
the port over SSH. Use `?mock` or `?replay` for local fixtures.

To try the UI without touching your own data, seed a demo — a project with a
lead, workers, history and a board; no session is started — into a separate
base directory and run a second instance on it:

```bash
npm run demo -- .agent-team/dev
cp config.example.toml .agent-team/dev/config.toml
AGENT_TEAM_PORT=9801 AGENT_TEAM_BASE_DIR=$PWD/.agent-team/dev node dist/server.js
```

CI (`.github/workflows/ci.yml`) runs `check`, `test` and `build` on every push
and pull request. Agent-facing project rules live in `.claude/CLAUDE.md`, with
task-specific playbooks under `.claude/skills/` (deploy, capture-sdk,
stream-debug, add-model, review).

Every backend's event mapping is tested against recorded real interactions
(`service/tests/snap/{claude,codex,cursor}/`): each fixture is a script (`<name>.ts`,
which also states what it verifies), the recording it produced
(`<name>.jsonl`) and the transcript the replay pins (`<name>.snap.md`).
`npm run capture -- <backend> <name>` records a fixture with your own login;
`npm run summarize -- <file.jsonl>` prints one line per frame. When a CLI
changes shape, re-record rather than guess.

## Configuration

Everything lives in `config.toml` (gitignored — `config.example.toml` is the
template). Accounts, providers and presets reload live on change; the port and
the auth cookie secret need a restart.

```toml
[auth]                       # omit the section to disable auth entirely
username = "agent"
password = "..."             # compared in plain text; use a long random one
session_secret = "..."       # openssl rand -hex 32
max_age_days = 30

[workspace]
archive_after_days = 14      # 0 disables archiving

[hosts.local]
label = "Local"
type = "local"

[accounts.work]              # extra Claude accounts, picked per agent
oauth_token = "sk-ant-oat01-..."   # from `claude setup-token`

[providers.deepseek]         # any Anthropic-compatible endpoint
api_key = "..."
base_url = "https://api.deepseek.com/anthropic"

[projects]                   # what new leads (and workers started without a model) run on
model = "cursor/gemini-4-argon"   # any model in the picker; Opus 5.5 when unset
effort = "high"

[cursor]                     # the cursor/ models
api_key = "..."              # a Cursor user or service account key, billed to its plan

[browser]                    # optional: live Chrome via bundled chrome-devtools CLI (see docs/browser-control.md)
# socket = "~/.cache/agent-team/cdp.sock"   # remote Linux <- SSH -R <- macOS (browser-bridge.mjs)
```

A provider name must be a prefix of the model ids routed to it, so
`[providers.deepseek]` serves `deepseek-v4-pro`.

### Environment

| Variable                       | Default   | Meaning                                 |
| ------------------------------ | --------- | --------------------------------------- |
| `AGENT_TEAM_PORT`              | `9800`    | HTTP + WebSocket port                   |
| `AGENT_TEAM_HOST`              | `0.0.0.0` | Address the server listens on           |
| `AGENT_TEAM_BASE_DIR`          | cwd       | Where `.agent-team/` is stored          |
| `AGENT_TEAM_WEB_DIR`           | bundled   | Where the built UI is served from       |
| `AGENT_TEAM_DEBUG`             | unset     | `1` logs raw CLI payloads               |
| `AGENT_TEAM_CLAUDE_EXECUTABLE` | the SDK's | The `claude` binary Claude sessions run |

State (workspaces, `history.db` and its search index, projects and their
boards, debug snapshots) lives under `.agent-team/` in the base directory.

## Available models

The model list is maintained by hand in
[`service/src/config/presets.ts`](service/src/config/presets.ts) — ids, labels, backend,
which reasoning-effort levels each one accepts, the default effort, for
Codex the context window and fast service tier, and for Cursor the model
parameters effort and fast mode are sent as. Adding a model means adding
an entry there **and** making sure the CLI on your `PATH` is new enough to
know the id.

A `[1m]` suffix selects the large context window: for Claude it is part of
the model id the CLI accepts; for Codex (`gpt-6-astra[1m]`, `gpt-5.6-*[1m]`)
the id is stripped and the 872K window is set through `model_context_window`.
The numbers come from `~/.codex/models_cache.json`.

Cursor models are `cursor/` + the id in Cursor's catalog
(`Cursor.models.list()`, which also lists each model's parameters and
default variant); the prefix keeps them apart from the Claude and GPT ids
that catalog shares.

Agent identities (name, avatar, colour) are presets in the same file.

## Running it as a service

`scripts/start-server.sh` builds a `PATH` that works under systemd. A user unit
is enough:

```ini
[Service]
ExecStart=%h/workspace/agent-team/scripts/start-server.sh
Restart=always
```

If you expose it beyond localhost, put it behind TLS and keep `[auth]` on —
agents here run with full filesystem access to the folders you give them.

To redeploy from inside a session — an agent working on this repo cannot
restart the server mid-turn without killing itself —
`scripts/deploy-deferred.sh [seconds]` builds and restarts after a delay,
detached from the caller; it logs to `~/.cache/agent-team-deploy.log`.

## Layout

```
service/src/     Node server
  server/        HTTP + WebSocket, auth, uploads, quota
  session/       one adapter per backend (claude.ts, codex.ts, cursor.ts)
  workspace/     message list, event aggregation, persistence, search
  project/       project leads, worker sessions, objectives, the panel's MCP tools
  config/        config.toml, agent + model lists (presets.ts, hand-maintained)
  browser/       bundled chrome-devtools CLI setup, skill sync, Unix-socket CDP proxy
  repo/          git status, PR lookups, directory completion
webview/src/     React UI (Vite)
  state/         WebSocket client and client-side aggregation
  chat/          transcript rendering, markdown, input helpers
  panels/        the side panels: agents, files, background work
  project/       the objectives board and dependency graph
  sidebar/ workspace/ viewport/ dev/ fonts/
scripts/         start script, deferred deploy, Mac->Linux browser bridge, SDK capture +
                 smoke tests, demo seed, font and file-icon import
skills/          skills bundled for agent sessions (browser-control)
.claude/         CLAUDE.md + skills: the rules and playbooks agents load when working here
```

## License

[Apache-2.0](LICENSE)
