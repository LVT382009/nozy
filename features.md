# CLI Feature Ideas — 606 ideas for a terminal AI coding agent

Collected: 2026-12-22
Purpose: a master idea list for a new terminal coding agent CLI.
Plan: first build a small, light core like Pi. Then pull ideas from this list.

## Legend

- ⭐ = fits a small, light v0.1 (Pi-like core). Low code, high value.
- 💡 = rare or standout idea. Few or no top agents have it as an identity.
- Plain items = normal roadmap ideas.

## Sources used

- TerminalBlog, State of Open-Source Coding Agents, Dec 2026 — https://terminalblog.com/blog/state-of-open-source-coding-agents-december-2026
- Cross-tool issue digest (Claude Code, Codex, Gemini CLI, Copilot CLI, OpenCode, Pi, Qwen Code), 2026-12-20 — https://github.com/HuggerHustle/ai-radar/blob/master/digests/2026-12-20/ai-cli.md
- Theoretical New Coding Agent (16-agent analysis) — https://wuu73.org/aiguide/coding-agents-theoretical-new-coding-agent
- Pi docs: extensions, skills, themes, packages — https://pi.dev/docs/latest/extensions and https://github.com/earendil-works/pi
- Claude Code docs: features overview, hooks — https://code.claude.com/docs/en/features-overview and https://code.claude.com/docs/en/hooks-guide
- Codex CLI features — https://developers.openai.com/codex/cli/features
- Clauday Ideas Radar (Nov–Dec 2026 editions) — https://clauday.com/article/496951db-3fc9-49f1-830c-6d125ff1d238 , https://clauday.com/article/0c51cbb6-c1c4-4deb-90dd-a36b05a4536d , https://clauday.com/article/c0854ccd-5273-4b7c-9ce0-89bfec935f3d
- ClickHouse Loom: needs from 139 Hacker News threads — https://github.com/ClickHouse/loom/issues/3498
- Big Ideas DB: AI coding agent ideas by demand — https://bigideasdb.com/ai-coding-agent-startup-ideas
- Superconductor, State of Agentic Engineering 2026 — https://www.superconductor.com/blog/state-of-agentic-engineering-2026
- 4,400 Hacker News posts: what people want built — https://www.indiehackers.com/post/what-4-400-hacker-news-posts-say-people-want-built-top-10-yVhrSCOwdTOlXvz7uOlf

## How to read this file

Each section is one area of a coding agent. Each idea has an ID like `4.7`.
Use IDs when you pick ideas for the roadmap (for example: "v0.1 = 1.1–1.5, 2.1–2.2, 2.7–2.8, 3.1, 4.1–4.2").

Suggested order:
1. v0.1: the ⭐ items. This gives a working light agent like Pi.
2. v0.2: the 💡 items that need little code.
3. Later: everything else, ordered by user demand.

Total ideas: see the summary at the end of this file.

## Contents

1. Core agent loop
2. Built-in file tools
3. Shell and terminal
4. Context and compaction
5. Memory and project knowledge
6. TUI and input experience
7. Themes and accessibility
8. Model providers and routing
9. Cost, tokens and speed
10. Sessions and durability
11. Undo, checkpoints and versioning
12. Git and GitHub workflow
13. Safety, permissions and sandbox
14. Testing and verification
15. Planning, specs and tasks
16. Sub-agents and multi-agent
17. Extensibility: skills, hooks, MCP, plugins
18. Headless, CI and automation
19. Review and collaboration
20. Observability, replay and debugging
21. Editor, IDE and desktop bridges
22. Vibe-coder and non-developer features
23. Learning, onboarding and docs
24. Distribution, packaging and platform
25. Wild, contrarian and futuristic ideas
26. Standout ideas with high star potential

---

## 1. Core agent loop

- **1.1** ⭐ Simple loop — one loop: send messages, run tools, repeat until the model stops.
- **1.2** ⭐ Step limit — a max step count per turn. Stop and say why when reached.
- **1.3** ⭐ Loop detection — spot repeated tool calls or repeated edits and stop early.
- **1.4** ⭐ Streaming turn — show tokens and tool events live as they arrive.
- **1.5** ⭐ Cancel key — `Ctrl+C` stops the current step and keeps partial work.
- **1.6** Auto-continue — if output was cut by max tokens, continue the turn.
- **1.7** Tool-call repair — fix malformed tool JSON and retry once.
- **1.8** Retry with backoff — retry 429 and 5xx errors with small random waits.
- **1.9** Mid-turn steering — type and send a new message while tools still run.
- **1.10** ⭐ Mode switch — plan / build / chat modes with `Tab`.
- **1.11** ⭐ Plan mode — read-only mode that denies edits and risky shell.
- **1.12** Auto-approve mode — allow all tools in a trusted project.
- **1.13** Turn summary line — one short line after each turn: files, commands, time.
- **1.14** Parallel tool calls — run independent read tools at the same time.
- **1.15** Serial risky calls — never run writes or shell calls in parallel.
- **1.16** Interruptible tools — send TERM on timeout, then KILL after a grace time.
- **1.17** Model failover — switch to a backup model after repeated provider errors.
- **1.18** Per-mode settings — different temperature and effort for plan vs build.
- **1.19** Reasoning effort toggle — low / medium / high effort per turn.
- **1.20** Self-critique pass — optional one-step review of the plan before edits.
- **1.21** ⭐ Ask-user tool — the agent asks a short multiple-choice question.
- **1.22** Fail loudly — no silent fallback. If a step fails, show it as a failure.
- **1.23** Truthful stop — never report "done" when the step limit cut the work.
- **1.24** Deadline — total time budget per task; stop and report when it expires.

## 2. Built-in file tools

- **2.1** ⭐ Read — read a file with line numbers.
- **2.2** ⭐ Read range — read only lines `offset` to `limit`.
- **2.3** ⭐ Write — create or replace a file, with `mkdir -p` for its folder.
- **2.4** ⭐ Edit — exact string replace in a file.
- **2.5** ⭐ Edit uniqueness — refuse an edit when the target text appears more than once.
- **2.6** Read-before-edit guard — refuse to edit a file the agent has not read.
- **2.7** Multi-edit batch — apply several edits to one file in one call.
- **2.8** Diff preview — show a unified diff before writing.
- **2.9** Append mode — add text to the end of a file without reading it all.
- **2.10** Delete tool — delete a file, with a confirm step.
- **2.11** Move tool — rename or move a file or folder.
- **2.12** ⭐ Grep — regex search with line numbers.
- **2.13** Grep context — search with N lines before and after.
- **2.14** ⭐ Glob — find files by pattern.
- **2.15** List directory — list a folder, one or two levels deep.
- **2.16** Binary detection — warn and skip binary files.
- **2.17** Image read — read an image for models that see images.
- **2.18** PDF read — extract text from PDF files.
- **2.19** File fingerprint — note when a file changed since the agent last read it.
- **2.20** Encoding guard — detect CRLF, BOM and non-UTF-8 and keep them.
- **2.21** Ignore rules — respect `.gitignore` and a custom ignore file.
- **2.22** Large-file outline — show headings or function names first.
- **2.23** Notebook read — read Jupyter cells.
- **2.24** Auto-format hook — format the file right after each edit.
- **2.25** Path guard — block paths outside the project or in a deny list.
- **2.26** Symlink guard — resolve symlinks before writing.

## 3. Shell and terminal

- **3.1** ⭐ Bash tool — run a command with a timeout (60s default).
- **3.2** ⭐ Output cap — cut huge output and point to the full log file.
- **3.3** ⭐ Exit code and time — show both in every tool result.
- **3.4** Persistent shell — keep `cd` and env vars between calls.
- **3.5** Background jobs — start, list, read and stop background commands.
- **3.6** Dev server detect — spot long-running servers and show the port and URL.
- **3.7** Stdin support — send input to a command.
- **3.8** PTY mode — run interactive commands in a real pseudo-terminal.
- **3.9** Live output tail — show long command output live in the TUI.
- **3.10** Kill process tree — stop child processes on timeout.
- **3.11** CWD drift guard — verify the working folder before each call.
- **3.12** Shell choice — bash, zsh, PowerShell or cmd per project.
- **3.13** Dangerous command check — flag `rm -rf`, `git reset --hard`, `sudo`.
- **3.14** Quote-safety check — catch unquoted vars before `rm`.
- **3.15** Command deny list — project-level list of blocked commands.
- **3.16** Network flag — mark commands that need network access.
- **3.17** Temp-dir mode — run risky commands in a temp folder.
- **3.18** Task runner detect — find npm, pnpm, bun, cargo, make scripts.
- **3.19** Env file load — load project `.env` vars into commands.
- **3.20** Shell history — save a per-session command log.
- **3.21** Completion signal — bell and desktop toast when a long command ends.
- **3.22** Stdin-less guard — detect commands that wait for input and warn.
- **3.23** Input injection scan — basic check for prompt injection in command output.

## 4. Context and compaction

- **4.1** ⭐ Token meter — show context use in the status bar.
- **4.2** ⭐ Auto-compact — compact the chat at a threshold and say so.
- **4.3** ⭐ `/compact` — compact now, with optional focus instructions.
- **4.4** Manual prompt — "compact when I say so" mode.
- **4.5** Two-tier compaction — first trim old tool results, then summarize.
- **4.6** Keep recent turns — always keep the last N turns verbatim.
- **4.7** Pin messages — never drop pinned messages or files.
- **4.8** Large output to disk — big tool results go to a file, with a short pointer.
- **4.9** File state cache — skip re-reading a file that did not change.
- **4.10** Changed-lines re-read — on re-read, send only lines that changed.
- **4.11** `/context` view — show what fills the context, by part.
- **4.12** Cache-friendly prefix — stable system prompt so prompt cache hits.
- **4.13** Cache markers — add cache markers per provider.
- **4.14** Cache hit rate — show cached tokens vs fresh tokens.
- **4.15** ⭐ `@file` mention — include a file in the prompt.
- **4.16** `@folder` mention — include a folder summary.
- **4.17** `@url` mention — fetch a page into context.
- **4.18** `@image` mention — attach an image.
- **4.19** Paste collapse — a big paste becomes a file plus a reference.
- **4.20** `/diff` — put the current git diff into context.
- **4.21** ⭐ Context files — auto-load `AGENTS.md` or `CLAUDE.md`.
- **4.22** Context ignore list — paths never sent to the model.
- **4.23** Readable summary — save each compaction summary to a file.
- **4.24** Context timeline — view and jump to any past context size.
- **4.25** Budget per mode — smaller budget in plan mode.
- **4.26** Tool-result age tag — mark older results so the model trusts them less.

## 5. Memory and project knowledge

- **5.1** ⭐ Project rules file — one `AGENTS.md` with build, test and style rules.
- **5.2** ⭐ Global rules file — rules in `~/.config/<agent>/AGENTS.md` for all projects.
- **5.3** Nested rules — `AGENTS.md` in subfolders applies to that subtree.
- **5.4** `/init` — scan the repo and write a first rules file.
- **5.5** `/remember` — save one fact to project memory.
- **5.6** Decision log — record why a choice was made, not only what changed.
- **5.7** Memory with owner and date — every note shows who wrote it and when.
- **5.8** Memory expiry — temporary notes need a review date.
- **5.9** Memory review — ask before saving a new note.
- **5.10** Memory search — search notes by keyword or meaning.
- **5.11** Memory invalidation — when a note is wrong, mark what cited it for review.
- **5.12** Session-to-session handoff file — a short file a new session reads first.
- **5.13** Auto-handoff — write the handoff file when a session ends.
- **5.14** Mistake notebook — remember failed attempts so the agent does not repeat them.
- **5.15** Rule conflict check — warn when two rules disagree.
- **5.16** Project map — a short index of modules and what each owns.
- **5.17** Caller lookup — before editing a function, list its callers.
- **5.18** Convention sniff — detect naming and layout style from the code.
- **5.19** Symbol index — local, cheap index of functions, classes and routes.
- **5.20** Docs index — find and cite local docs and ADRs.
- **5.21** Team knowledge sync — shared notes folder in the repo.
- **5.22** Memory diff — show what the agent learned this session.
- **5.23** Forget command — delete one note or clear a scope.
- **5.24** Privacy scope — keep personal notes out of the repo.

## 6. TUI and input experience

- **6.1** ⭐ One-line input — simple prompt line with history.
- **6.2** ⭐ Slash commands — `/help`, `/model`, `/clear`, `/compact`, `/quit`.
- **6.3** ⭐ Streaming markdown — render code blocks and lists live.
- **6.4** ⭐ Tool lines — one compact line per tool call: name, args, status.
- **6.5** ⭐ Expand tool output — key to open or hide the full result.
- **6.6** ⭐ Status bar — model, folder, tokens, git branch, mode.
- **6.7** ⭐ Keyboard interrupt — `Esc` or `Ctrl+C` to stop.
- **6.8** Input history — up arrow through past prompts.
- **6.9** Multiline input — Shift+Enter or `Ctrl+J` for a new line.
- **6.10** `Ctrl+R` history search — search past prompts.
- **6.11** `@` file autocomplete — fuzzy file picker in the prompt.
- **6.12** `/` command autocomplete — with one-line help.
- **6.13** Model picker — search models and see prices.
- **6.14** `/model` switch — change model mid-session.
- **6.15** Favorite models — cycle with `Ctrl+P`.
- **6.16** Scrollback — full transcript, searchable.
- **6.17** Copy key — copy last answer or code block to clipboard.
- **6.18** Paste image — paste a screenshot from clipboard.
- **6.19** Collapse long results — keep the screen calm by default.
- **6.20** Diff coloring — green and red with clear signs for color-blind users.
- **6.21** Spinner with state — show "thinking", "running bash", "waiting" words.
- **6.22** Approval prompt — clear `y / n / always / edit` choices.
- **6.23** Terminal title — show task status in the tab title.
- **6.24** Focus mode — hide tool noise, show only answers.
- **6.25** Side panel — optional plan or todo panel.
- **6.26** `/export` — save the transcript as Markdown.
- **6.27** Small terminals — layout works down to 80 columns.

## 7. Themes and accessibility

- **7.1** ⭐ Basic theme — one clean dark theme, no setup.
- **7.2** ⭐ Light theme — auto-detect from terminal background.
- **7.3** Theme files — simple JSON themes users can share.
- **7.4** `/theme` preview — preview and save a theme.
- **7.5** Live theme update — follow terminal light/dark changes.
- **7.6** `NO_COLOR` support — no color when the env var is set.
- **7.7** Color-blind safe palette — do not use color alone for status.
- **7.8** Screen-reader mode — plain text stream, no redraw tricks.
- **7.9** High contrast mode — stronger text and diff colors.
- **7.10** Unicode fallback — ASCII borders and symbols on request.
- **7.11** Non-Latin text — correct width for CJK, Thai, Tamil and Arabic.
- **7.12** Large text layout — optional wide spacing.
- **7.13** Reduce motion — turn off spinners and animations.
- **7.14** Custom key bindings — remap keys in a config file.
- **7.15** Minimal prompt symbol — plain `>` for easy screen reading.
- **7.16** Terminal capability detect — downgrade when color or width is missing.
- **7.17** Theme gallery — a repo of community themes.
- **7.18** Export colors match theme — HTML and text exports use the same palette.

## 8. Model providers and routing

- **8.1** ⭐ One OpenAI-compatible provider — covers many local and hosted models.
- **8.2** ⭐ Anthropic provider — native messages and tool use.
- **8.3** ⭐ Google Gemini provider — native API.
- **8.4** ⭐ Environment API keys — read keys from env vars.
- **8.5** ⭐ `models.json` — add custom providers and models by file.
- **8.6** Ollama support — local models with zero config.
- **8.7** LM Studio and llama.cpp support — local OpenAI-style servers.
- **8.8** OpenRouter support — many models with one key.
- **8.9** GitHub Copilot and other OAuth logins.
- **8.10** Provider lists — Groq, Cerebras, Mistral, xAI, DeepSeek, Qwen, Kimi, MiniMax, NVIDIA, Bedrock, Vertex, Azure.
- **8.11** Model roles — cheap model for small tasks, strong model for planning.
- **8.12** ⭐ Per-task model — `/model plan` and `/model edit`.
- **8.13** Auto model fallback — switch model on rate limit or outage.
- **8.14** Model health check — ping every provider at start.
- **8.15** Context and price table — show limits and prices for each model.
- **8.16** Vision flag — only offer image tools to vision models.
- **8.17** Tool-use flag — hide tools from models without tool calling.
- **8.18** Structured output fallback — use JSON mode when tool calls are weak.
- **8.19** Reasoning tokens — pass effort and show thinking budget.
- **8.20** Streaming on/off — disable streaming for flaky providers.
- **8.21** Proxy settings — HTTP proxy support.
- **8.22** Custom headers — per-provider extra headers.
- **8.23** Tokenizer estimate — local token count when the provider has none.
- **8.24** Model benchmark note — show a small note of real-world task results.
- **8.25** Zero-data-retention flag — warn when a provider keeps data.

## 9. Cost, tokens and speed

- **9.1** ⭐ Turn cost — tokens and money for each turn.
- **9.2** ⭐ Session total — running total in the status bar.
- **9.3** Daily and weekly totals — local ledger of spend.
- **9.4** Cost per task — tag turns with a task name.
- **9.5** Cheap model nudge — warn when a small task uses an expensive model.
- **9.6** Budget cap — stop the turn when the limit is reached.
- **9.7** Per-subagent cost — cost of each helper agent.
- **9.8** Retry cost note — show money lost to retries.
- **9.9** Cache savings — show money saved by prompt cache.
- **9.10** Idle session guard — stop paying for idle sessions.
- **9.11** Speed meter — tokens per second per turn.
- **9.12** Time to first token — show latency.
- **9.13** Token breakdown — input, output, cache read, cache write, thinking.
- **9.14** `/cost` command — clear cost table for the session.
- **9.15** Free-tier tracker — show free-tier limits per provider.
- **9.16** Spend export — CSV of all sessions and cost.
- **9.17** Price table update — fetch price list and cache it.
- **9.18** Local model savings — show money saved with local models.
- **9.19** Slow tool warning — flag tools that take more than N seconds.
- **9.20** Startup time target — start in under 100 ms.
- **9.21** Lazy load — load UI panels and extensions on demand.
- **9.22** Small binary — no runtime needed; one file download.

## 10. Sessions and durability

- **10.1** ⭐ JSONL session file — one line per event, easy to read.
- **10.2** ⭐ `--continue` — resume the last session in this folder.
- **10.3** ⭐ `--resume` picker — choose a past session from a list.
- **10.4** ⭐ Save every turn — write to disk as each event happens.
- **10.5** Crash-safe write — flush each event; atomic rename on save.
- **10.6** Session tree — sessions can branch from any message.
- **10.7** `/tree` — view the branch tree and jump to a node.
- **10.8** `/fork` — start a new session from a selected message.
- **10.9** `/clone` — duplicate the current session.
- **10.10** Auto titles — name sessions from the first prompt.
- **10.11** Session search — search all sessions by text.
- **10.12** Archive — hide old sessions; restore them later.
- **10.13** Per-project folders — sessions grouped by repo path.
- **10.14** Export as Markdown — one command to save a readable transcript.
- **10.15** Share as gist — upload a masked transcript.
- **10.16** Resume same tools — a resumed session keeps its enabled tools.
- **10.17** Resume check — verify folder and git state before resume.
- **10.18** Crash recovery — find and restore a session that ended mid-turn.
- **10.19** Single-writer lock — stop two processes from writing one session.
- **10.20** Idle marker — mark sessions that wait for the user.
- **10.21** Truthful states — `running`, `done`, `failed`, `idle` only when true.
- **10.22** Summary history — keep each compaction summary.
- **10.23** Attach — connect a second terminal to a live session.
- **10.24** Saved queue — queued prompts survive restart.
- **10.25** Handoff note — short summary written for the next session.
- **10.26** Session size cap — prune old tool output in very long sessions.

## 11. Undo, checkpoints and versioning

- **11.1** ⭐ Snapshot before edit — copy each file before the agent changes it.
- **11.2** ⭐ `/undo` — revert the files changed in the last turn.
- **11.3** 💡 `/rewind <turn>` — jump back to any earlier turn, files and all.
- **11.4** Shadow git — keep checkpoints in a hidden repo, not in the user's git.
- **11.5** Clean user git — checkpoints never add commits or stashes.
- **11.6** Per-tool checkpoint — each write and shell call gets its own point.
- **11.7** Preview rewind — show the changes before restoring.
- **11.8** Rewind after crash — works from the session file alone.
- **11.9** Named checkpoints — `/checkpoint good-state`.
- **11.10** Side-effect list — show what shell commands did that cannot be undone.
- **11.11** Undo changed files only — skip untouched files.
- **11.12** Archive instead of delete — keep removed content recoverable.
- **11.13** Retention — keep the last N checkpoints, drop older ones.
- **11.14** Size bar — show checkpoint disk use.
- **11.15** 💡 Rewind branches — go back and keep the old future too.
- **11.16** Auto checkpoint — take one before any risky command.
- **11.17** Checkpoint on ask — snapshot when a permission prompt appears.
- **11.18** Restore one file — bring back a single file from a checkpoint.
- **11.19** Compare checkpoints — diff two points in time.
- **11.20** Attach checkpoint to bug report — export the failing state.

## 12. Git and GitHub workflow

- **12.1** ⭐ Branch and status — show git branch and dirty state.
- **12.2** ⭐ `git diff` tool — let the agent see uncommitted changes.
- **12.3** ⭐ No silent commits — never commit without a clear instruction.
- **12.4** `/commit` — the agent writes a message and commits.
- **12.5** Human commit message mode — the agent stages only; the human writes the message.
- **12.6** Commit per turn — optional, off by default.
- **12.7** Commit style learning — read `git log` and match the message style.
- **12.8** `/pr` — create a draft pull request with a description from the session.
- **12.9** PR description writer — summary, changes, tests, risks.
- **12.10** `/review` — review the current branch diff.
- **12.11** Conflict helper — show both sides and suggest a merge.
- **12.12** Worktree per session — each task gets its own folder and branch.
- **12.13** Push guard — never push or deploy without asking.
- **12.14** Staged-only diff — review only what is staged.
- **12.15** 💡 Blame with session link — `git blame` points to the session that wrote the line.
- **12.16** 💡 Line provenance — for a line, show the prompt and reason behind it.
- **12.17** Issue reader — load a GitHub issue with `gh`.
- **12.18** Issue to branch — create a branch named from the issue.
- **12.19** CI status tool — show checks for the current branch.
- **12.20** Wait for checks — poll CI and report results.
- **12.21** Changelog writer — group changes by type.
- **12.22** Revert helper — revert one commit safely.
- **12.23** Bisect helper — guide a `git bisect` run.
- **12.24** 💡 PR packaging — shape a PR the way the target repo wants it: CI hints, short rationale, review cost.
- **12.25** Merge-rate memory — remember which repos accept outside PRs and stop flooding the rest.
- **12.26** Branch name suggestion — from the task title.

## 13. Safety, permissions and sandbox

- **13.1** ⭐ Ask before risky tools — confirm writes and shell commands.
- **13.2** ⭐ Session allow — "always allow this in this session".
- **13.3** ⭐ Project policy file — allow, ask or deny per tool pattern.
- **13.4** Allow list — patterns like `git status*`, `npm test*`.
- **13.5** 💡 Separate approval and sandbox — two independent settings.
- **13.6** Read-only level — no writes, no side effects.
- **13.7** Workspace-write level — writes only inside the project folder.
- **13.8** Full-access level — clearly marked as dangerous.
- **13.9** 💡 Auto-approve in sandbox — no prompts for actions inside the sandbox; ask outside.
- **13.10** 💡 Fail closed — refuse to run if the sandbox cannot be enforced.
- **13.11** macOS sandbox — Seatbelt profile.
- **13.12** Linux sandbox — bubblewrap plus Landlock.
- **13.13** Windows sandbox — AppContainer and restricted tokens.
- **13.14** Path deny list — `.env`, SSH keys, secrets folders.
- **13.15** Secret redaction — mask keys in tool output before sending to the model.
- **13.16** Prompt-injection wrap — mark fetched web and file text as untrusted data.
- **13.17** Config self-edit guard — the agent cannot loosen its own policy.
- **13.18** 💡 Undo-class gate — reversible actions run with a checkpoint; only irreversible ones need a human.
- **13.19** No dark patterns — the "always allow" option is not the default.
- **13.20** Permission audit log — every decision with time and reason.
- **13.21** Dry run policy — show what the policy would allow before a task.
- **13.22** Network permission — mark tools and commands that use the network.
- **13.23** Workspace trust prompt — ask once per new repo.
- **13.24** Auto-mode classifier — small model checks whether a command is risky.
- **13.25** Command sanitizer — reject unquoted `$VAR` in destructive paths.
- **13.26** Read restrictions — limit which files the agent may read, not only write.

## 14. Testing and verification

- **14.1** ⭐ Detect test command — read `package.json`, `Cargo.toml`, `Makefile`, `pyproject.toml`.
- **14.2** ⭐ Test result summary — pass/fail counts and the first failing asserts.
- **14.3** Test-only tool — run one test file or one test name.
- **14.4** 💡 Test integrity check — flag deleted, skipped or weakened tests in the diff.
- **14.5** 💡 Scope drift check — flag edits that go past the task.
- **14.6** 💡 Outside verifier — a separate check decides if the goal is met; the worker cannot override it.
- **14.7** 💡 Hard stop conditions — completion rules the loop cannot reinterpret.
- **14.8** Evidence file — save commands, exit codes and output as proof of "done".
- **14.9** 💡 Verified claims — "tests pass" must match real command output.
- **14.10** 💡 Rules compiler — turn implicit project rules into tests before agents start.
- **14.11** Coverage delta — show coverage change per turn.
- **14.12** Flaky test note — flag tests that fail on retry.
- **14.13** Test time budget — stop slow suites and report.
- **14.14** Affected tests only — run tests related to changed files.
- **14.15** Reproduce first — write a failing test before a fix.
- **14.16** Auto-fix loop — retry with test output, max 3 tries.
- **14.17** Failure dedupe — collapse the same error in many places.
- **14.18** Manual QA list — plain steps a person can follow.
- **14.19** "What could break" list — side effects and risky spots.
- **14.20** Mutation lite — break one line on purpose to see if a test catches it.
- **14.21** Done gate — done means tests pass, types check, lint is clean.
- **14.22** Typecheck tool — quick check for TS, Go, Rust, Python.
- **14.23** Browser smoke hook — open the app and check key pages.
- **14.24** Perf check — compare a simple benchmark before and after.
- **14.25** Regression test suggestion — propose a new test for each bug fixed.
- **14.26** Verify handoff — check that a claimed merge or deploy is real.

## 15. Planning, specs and tasks

- **15.1** ⭐ Todo tool — the agent keeps a short task list and updates it.
- **15.2** ⭐ Plan first — in plan mode, write the plan before any edit.
- **15.3** Plan file — save the plan to `.agent/plans/` so it survives the session.
- **15.4** Editable plan — the user can change the plan before the agent starts.
- **15.5** File-based tasks — status in a file, not only in the context window.
- **15.6** Spec next to the code — keep the reason for a change with the change.
- **15.7** Spec template — goal, non-goals, constraints, done rules.
- **15.8** Assumption list — write down what the agent guessed.
- **15.9** 💡 Acceptance contract — both sides agree on success rules before work starts.
- **15.10** Scope guard — stop and ask when the work grows past the spec.
- **15.11** Task statuses — todo, doing, blocked, done, dropped.
- **15.12** Subtask breakdown — split a big task into small steps.
- **15.13** Cost preview — guess steps and tokens before a big task.
- **15.14** Replan diff — show what changed when the plan changes.
- **15.15** Decisions needed — a list of open choices for the user.
- **15.16** Multiple-choice questions — ask with options, not open text.
- **15.17** Two or three options — offer alternatives with trade-offs.
- **15.18** Risk list — known risks and how to reduce them.
- **15.19** Definition of done — a checklist the agent must pass.
- **15.20** Question budget — limit how many questions the agent asks.
- **15.21** 💡 Interview mode — the agent asks first and builds only after your answers.
- **15.22** Resume a plan — load an old plan file and continue it.
- **15.23** Next-step hint — one suggested next action at the end of a turn.
- **15.24** Explore-first mode — map the codebase before planning.

## 16. Sub-agents and multi-agent

- **16.1** ⭐ None in the core — keep v0.1 single-agent, like Pi.
- **16.2** Sub-agent tool — added by an extension, not built in.
- **16.3** Scout agent — read-only search and summarize helper.
- **16.4** Planner agent — makes the plan in a clean context.
- **16.5** Reviewer agent — reviews the main agent's diff.
- **16.6** Summarizer agent — writes compaction summaries.
- **16.7** Per-child model — cheap model for scouts, strong for planners.
- **16.8** Per-child tools — a child gets only the tools it needs.
- **16.9** Per-child cost — tokens and money for each helper.
- **16.10** Child budget — step and context limit per helper.
- **16.11** Clean context — the child returns only a summary.
- **16.12** Worktree per child — each helper works in its own git worktree.
- **16.13** File overlap warning — warn when two helpers touch the same file.
- **16.14** 💡 Truthful child state — a dead or capped helper never shows as running.
- **16.15** Kill helper — stop one helper without stopping the rest.
- **16.16** Background helper — start a helper and keep working.
- **16.17** 💡 Shared session — a teammate can join the same agent session.
- **16.18** 💡 Conflict policy — a declared rule for who wins when two agents edit the same code.
- **16.19** 💡 Semantic conflict check — catch logic conflicts before merge, not only text conflicts.
- **16.20** Shared task board — all helpers see and claim tasks.
- **16.21** Agent messages — one helper can send a short note to another.
- **16.22** 💡 Handoff record — evidence, approval state and a safe-to-retry flag.
- **16.23** Chain workflow — scout, then plan, then code, then review.
- **16.24** Fleet view — one TUI screen with the state of all helpers.
- **16.25** Role permissions — each helper has its own limits.
- **16.26** Agent signature — mark commits and notes with the agent name.

## 17. Extensibility: skills, hooks, MCP, plugins

- **17.1** ⭐ Hooks first — project shell commands at key events; no plugin SDK needed.
- **17.2** ⭐ Markdown prompts — reusable slash commands from `.agent/prompts/*.md`.
- **17.3** ⭐ Skills folder — `.agent/skills/<name>/SKILL.md` read only when needed.
- **17.4** Skill auto-invoke — the model sees skill descriptions and loads one when useful.
- **17.5** `/skill:name` — call a skill by name.
- **17.6** Prompt args — `$1` and `$@` in prompt templates.
- **17.7** Custom tools — extension API to add a tool.
- **17.8** Event hooks — block or change a tool call before it runs.
- **17.9** Context hooks — add text at session start or before a turn.
- **17.10** Custom commands — register new slash commands.
- **17.11** Persistent extension state — save data between runs.
- **17.12** Custom rendering — choose how a tool result looks in the TUI.
- **17.13** Custom UI — dialogs, pickers and wizards.
- **17.14** Register provider — add a model provider in code.
- **17.15** MCP client (stdio) — connect local MCP tools.
- **17.16** MCP client (HTTP) — connect remote MCP servers.
- **17.17** Deferred MCP tools — load MCP tools only when needed.
- **17.18** 💡 MCP server mode — the agent exposes itself as an MCP server for other agents.
- **17.19** Packages — install skills, prompts, themes and hooks from npm, git or a local path.
- **17.20** `/reload` — hot reload extensions without restart.
- **17.21** Extension permissions — declare what an extension may touch.
- **17.22** 💡 Middleware chain — ordered layers for logging, permissions, compaction and loop detection.
- **17.23** Extension test kit — fake model and fake tools for testing.
- **17.24** Skills registry — search and install community skills.
- **17.25** Theme as package — ship themes with the same install command.
- **17.26** Template repo — `create-agent-package` starter.

## 18. Headless, CI and automation

- **18.1** ⭐ `-p` print mode — one prompt in, answer out, then exit.
- **18.2** ⭐ JSON event stream — machine-readable events for tools.
- **18.3** ⭐ Clear exit codes — one code per failure type.
- **18.4** ⭐ Prompt from stdin — pipe text into the agent.
- **18.5** `--tools` flag — enable or disable tools from the command line.
- **18.6** `--model` flag — pick the model per run.
- **18.7** `--cwd` flag — set the working folder.
- **18.8** `--max-steps` flag — hard limit for unattended runs.
- **18.9** `--format text|json|jsonl` — pick output type.
- **18.10** CI auto-detect — no TUI when there is no terminal.
- **18.11** GitHub Action — run the agent on issues and PRs.
- **18.12** Pre-commit mode — check staged changes before commit.
- **18.13** Lint-fix mode — fix lint errors in a loop until clean.
- **18.14** Label trigger — start work when an issue gets a label.
- **18.15** Scheduled runs — run a saved prompt on a schedule.
- **18.16** Durable jobs — work survives a closed terminal.
- **18.17** Job queue — priority list of pending tasks.
- **18.18** Prompt from file — run a saved prompt file.
- **18.19** ACP support — editor protocol (Zed and others).
- **18.20** SDK and RPC mode — embed the agent in other programs.
- **18.21** Webhook trigger — start a run from an HTTP call.
- **18.22** Isolated service copies — work on a copy of the app and its data.
- **18.23** 💡 CI lease — share scarce CI runners between agents with a queue.
- **18.24** Dry-run flag — show the plan and tool calls without running them.

## 19. Review and collaboration

- **19.1** ⭐ `/review` — review the current diff in the terminal.
- **19.2** 💡 Independent reviewer — a separate reviewer pass, not the same agent checking itself.
- **19.3** Line comments — comments on diff lines go back to the author agent as one prompt.
- **19.4** 💡 Plain-English report — what changed, what could break, what to test.
- **19.5** 💡 "Decided for you" list — choices the agent made that you did not state.
- **19.6** Risk flags — mark changed files by risk level.
- **19.7** Review by turn — review each turn, not the whole blob.
- **19.8** PR comments — sync review notes with GitHub.
- **19.9** Shared session — invite a teammate to the same session.
- **19.10** Share link — masked transcript link for a bug report.
- **19.11** Review checklist — built from project rules.
- **19.12** Diff summary — a short map of changes before deep review.
- **19.13** 💡 Second model review — ask a different model to review.
- **19.14** Explain change — explain a diff to someone new to the code.
- **19.15** Pair mode — a human drives and the agent only watches and explains.
- **19.16** Review templates — security, perf or style focus.
- **19.17** Approval record — who approved what and when.
- **19.18** Team inbox — review requests waiting for you.
- **19.19** Inline comments — comment threads inside the TUI.
- **19.20** Manager export — one-page summary of a week of agent work.
- **19.21** 💡 Acceptance contract — author and reviewer agree on done rules first.
- **19.22** Learning note — what a reviewer should understand after this change.

## 20. Observability, replay and debugging

- **20.1** ⭐ Session log file — every event saved as JSONL on disk.
- **20.2** ⭐ `/log` — show raw events for the current session.
- **20.3** Tool timeline — list each tool call with time and duration.
- **20.4** 💡 Wire log — exact request and response for every model turn.
- **20.5** 💡 Foreign text mark — mark any text the user did not write.
- **20.6** 💡 Survives compaction — the wire log is never compacted away.
- **20.7** `/why <thing>` — answer "why did the agent do that" from the log.
- **20.8** Replay session — step through a past run, step by step.
- **20.9** Fork from a step — continue a past run from any step.
- **20.10** Diff two runs — compare prompts, tools and results.
- **20.11** Share replay — export as a clean text file or GIF.
- **20.12** Timeline scrubber — move back and forward in the TUI.
- **20.13** Restore state — bring files back to a point in the replay.
- **20.14** Child timeline — follow a helper agent's steps.
- **20.15** Loop trace — show the repeated pattern that tripped the loop guard.
- **20.16** Keep error body — never drop the provider's error text.
- **20.17** Stream error log — record mid-stream errors and retries.
- **20.18** Completeness mark — say when output was cut short.
- **20.19** Cache miss reason — explain why prompt cache did not hit.
- **20.20** 💡 Header visibility — show hidden experiment or routing headers.
- **20.21** Local only — telemetry off by default.
- **20.22** Bug bundle — one command to export a masked debug file.
- **20.23** Deterministic replay — re-run a session offline with saved model output.
- **20.24** Cost and time chart — small ASCII chart in the terminal.

## 21. Editor, IDE and desktop bridges

- **21.1** ⭐ `$EDITOR` support — open the last result or diff in your editor.
- **21.2** `/edit` — open the current prompt in `$EDITOR`.
- **21.3** VS Code extension — run the CLI in the integrated terminal.
- **21.4** Neovim plugin — send selection to the agent.
- **21.5** JetBrains plugin.
- **21.6** LSP tool — definitions and references from a language server.
- **21.7** Diagnostics tool — type errors right after an edit.
- **21.8** IDE file open — click a path to open it in the IDE.
- **21.9** Desktop wrapper — small Tauri app around the same core.
- **21.10** Web UI — same session in a browser tab.
- **21.11** Mobile view — read sessions and answer questions from a phone.
- **21.12** tmux integration — each session in a tmux window.
- **21.13** Split view — two sessions side by side.
- **21.14** ACP — run as an editor agent over the Agent Client Protocol.
- **21.15** Browser preview tool — open a URL and read the page.
- **21.16** Screenshot tool — capture the app for the model.
- **21.17** Clipboard bridge — copy and paste between the TUI and other apps.
- **21.18** Phone notifications — ping when the agent needs you.

## 22. Vibe-coder and non-developer features

- **22.1** ⭐ Plain summary — short everyday words after each task.
- **22.2** No-jargon mode — replace dev terms with simple words.
- **22.3** Project glossary — keep the app's own terms consistent.
- **22.4** "What to check" steps — a short manual test list.
- **22.5** Safe mode — hide scary terminal details unless asked.
- **22.6** Preview link — start the app and show the URL.
- **22.7** Report card — did it finish, what changed, what to try.
- **22.8** Simple cost line — "about 3 cents" instead of token tables.
- **22.9** Big-decision pause — always ask before changing auth or payments.
- **22.10** Before/after screenshots in the summary.
- **22.11** "Go back" undo — one simple command to undo the last task.
- **22.12** Plain multiple choice — ask with clear options.
- **22.13** Why button — explain one action in one sentence.
- **22.14** Guardrail list — protected files and areas for non-devs.
- **22.15** Human deploy click — publish only with a clear yes.
- **22.16** Learning cards — tiny lessons tied to the work done.
- **22.17** Error translator — turn a stack trace into plain words.
- **22.18** Browser demo mode — click through the main flow after a change.
- **22.19** Publish checklist — domain, env vars, secrets.
- **22.20** User-visible change list — "what is different for users".

## 23. Learning, onboarding and docs

- **23.1** ⭐ `/help` — one small card with the main keys and commands.
- **23.2** ⭐ First-run wizard — pick a provider and paste a key.
- **23.3** ⭐ `/init` — write a first `AGENTS.md` for the repo.
- **23.4** `/guide` — short walkthrough inside the CLI.
- **23.5** `/examples` — ready prompts to try.
- **23.6** Key cheat sheet — overlay with all shortcuts.
- **23.7** `doctor` — check keys, tools, git and terminal support.
- **23.8** Fix-it errors — every error names the next step.
- **23.9** `config explain` — show where each setting comes from.
- **23.10** Man-style help — full manual in the terminal.
- **23.11** README demo — one short GIF that shows the hook.
- **23.12** Migration guide — move rules and prompts from Claude Code or Codex.
- **23.13** Shell completions — bash, zsh, fish, PowerShell.
- **23.14** Version and update check — one command.
- **23.15** `/whats-new` — short notes after an update.
- **23.16** Task templates — "fix bug", "add test", "review".
- **23.17** Model test — send a tiny prompt to check a new key.
- **23.18** 💡 Self-aware CLI — the agent knows its own flags and hotkeys.

## 24. Distribution, packaging and platform

- **24.1** ⭐ One-line install — `curl -fsSL ... | sh`.
- **24.2** ⭐ npm package — `npx your-cli`.
- **24.3** ⭐ Single binary — compiled Rust, Go or Bun one-file build.
- **24.4** Homebrew tap.
- **24.5** Windows package — scoop or winget.
- **24.6** apt, dnf, cargo and pip packages.
- **24.7** Docker image.
- **24.8** Checksums on every release.
- **24.9** Self-update command.
- **24.10** No runtime dependencies.
- **24.11** 💡 Native Windows — full support without WSL.
- **24.12** arm64 builds — Apple silicon and Linux ARM.
- **24.13** Shell completions in the package.
- **24.14** Signed builds.
- **24.15** Version pin per project.
- **24.16** Offline install guide.
- **24.17** Package registry — one place to install extensions.
- **24.18** Fast start — under 100 ms to prompt.
- **24.19** Small install — under 20 MB.

## 25. Wild, contrarian and futuristic ideas

- **25.1** 💡 No-shell agent — safe scoped build and test tools only, no bash.
- **25.2** Agent that never commits — the human always owns git.
- **25.3** 💡 Test-first agent — no source edit without a failing test first.
- **25.4** 💡 Reverse benchmark — score how fast a model says "this task is impossible".
- **25.5** Impossible-task stop — stop early when requirements contradict.
- **25.6** Voice input and spoken summary.
- **25.7** Turn terminal screenshots into Markdown.
- **25.8** 💡 Unix filter mode — `cat log | agent "find the error" | jq`.
- **25.9** File watcher — react to file changes on its own.
- **25.10** Chat gateway — control the agent from Telegram or Slack.
- **25.11** Next-action nudge — "the build is red, want me to fix it?".
- **25.12** 💡 Open task-state format — a shared schema for handoff between different agents.
- **25.13** 💡 Rules-to-tests — extract implicit project rules into real tests.
- **25.14** 💡 Living behavior map — a map of user-visible behaviors, owners and tests.
- **25.15** "Time to understand" score — how long a new person needs to review a change.
- **25.16** Teach-me mode — explain the change like a teacher.
- **25.17** 💡 Execution receipts — record requested vs approved vs executed vs succeeded.
- **25.18** Injection canary — a test that catches hidden instructions in tool output.
- **25.19** 💡 Negotiated acceptance contract — two agents agree on done rules before work.
- **25.20** On-device tiny model — local safety and summary checks with no network.
- **25.21** 💡 Team decision memory — decisions with author, evidence and expiry.
- **25.22** Refuse vague tasks — ask for a success test before starting.
- **25.23** Hardware hook — let the agent drive a device or robot tool.
- **25.24** Multi-repo mode — one task across several repositories.
- **25.25** App runner — starts the app and clicks through main flows without extra setup.
- **25.26** 💡 Standing-instruction registry — every rule has an owner, reason and renewal date.

## 26. Standout ideas with high star potential

These are the ideas most likely to make people talk, share and star. Pick one as the main identity.

- **26.1** 💡 **The agent that must prove it is done** — an outside verifier checks tests, diff scope and evidence before "done" is accepted. One-line pitch: *Other agents say done. This one has to prove it.*
- **26.2** 💡 **The rules compiler** — turns hidden project rules into tests before agents start. Evidence: 0 of 24 gamed tests with rules encoded, 9 of 96 tickets broken without them.
- **26.3** 💡 **The living behavior map** — a map of user-visible features, owners and tests for AI-grown codebases.
- **26.4** 💡 **The flight recorder** — local wire-level log that survives compaction, marks foreign text, and links code lines to sessions.
- **26.5** 💡 **The plain-English reviewer** — a report of hidden choices, risks and what to test, for people who cannot read code.
- **26.6** 💡 **The agent with no shell** — safe, scoped tools by design; human owns commits.
- **26.7** 💡 **The test-integrity watchdog** — blocks "fixes" that weaken, delete or skip tests.
- **26.8** 💡 **The replayable agent** — record, scrub, fork and share any session like a video.
- **26.9** 💡 **The multi-agent referee** — a clear rule for who wins when parallel agents edit the same code.
- **26.10** 💡 **The durable job runner** — an editable prompt queue and jobs that survive a closed terminal.
- **26.11** 💡 **The Windows-first agent** — one small binary with a real Windows sandbox.
- **26.12** 💡 **The time-machine agent** — rewind any turn, even after a crash, without touching your git.
- **26.13** 💡 **The cost-meter agent** — per-task, per-subagent spend visible at all times.
- **26.14** 💡 **The interview agent** — asks sharp questions before it builds anything.
- **26.15** 💡 **The offline binary** — one small file, local models, no account, no network needed.
- **26.16** 💡 **The PR packager** — shapes outside pull requests the way each maintainer wants them.
- **26.17** 💡 **The impossible-task model** — fastest to say no when a task cannot work.
- **26.18** 💡 **The team memory** — shared decisions with provenance and invalidation.
- **26.19** 💡 **The Unix filter agent** — a composable tool for pipes and scripts.
- **26.20** 💡 **The handoff format** — an open schema for task state between agents.

---

## Suggested v0.1 — small and light, like Pi

The goal: one working core, small code base, easy to read.

| Area | Ideas |
|---|---|
| Loop | 1.1, 1.2, 1.3, 1.4, 1.5, 1.22, 1.23 |
| Tools | 2.1, 2.2, 2.3, 2.4, 2.5, 2.12, 2.14, 3.1, 3.2, 3.3 |
| Context | 4.1, 4.2, 4.3, 4.8, 4.9, 4.21 |
| TUI | 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8 |
| Providers | 8.1, 8.2, 8.3, 8.4, 8.5 |
| Sessions | 10.1, 10.2, 10.3, 10.4, 10.5 |
| Hooks and prompts | 17.1, 17.2 |
| Headless | 18.1, 18.2, 18.3, 18.5, 18.6 |
| Safety | 13.1, 13.2, 13.3 |

## Suggested v0.2 — the hook

Pick one standout idea (section 26) and build it well. Cheap ones to start with:

- 11.2 + 11.3 + 11.4 (undo and rewind with a shadow git)
- 14.4 + 14.5 + 14.6 (prove it is done)
- 19.2 + 19.4 + 19.5 (plain-English review)
- 20.4 + 20.5 + 20.6 (flight recorder)

## Summary

- Total ideas: 606
- Sections: 26
- v0.1 fits a Pi-like core: about 50 ideas
- Standout ideas: 20 (section 26)

## Note on the date and sources

Star counts, issue links and radar posts are from November and December 2026 snapshots. Numbers move fast. Re-check a source before you cite it in a README or launch post.
