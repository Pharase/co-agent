# Co-Agent

Claude Code as the lead of a team. Claude splits your task, hands the parts to other coding agents you already have, reviews what they return, and does the hard parts itself.

| Member | Role |
|--------|------|
| **Claude A** (your session) | PM and senior dev: plans, reviews, design and security code, talks to you |
| **Claude B** (second account, optional) | Co-agent for long independent jobs |
| **Codex**, **GitHub Copilot** | Junior devs: code from a spec, review each other's diffs |
| **Antigravity** | Small code, tests and second opinions |
| **CodeGPT** | Short questions |
| **Local agent** (Ollama) | Runs given tests and builds, summarises files; free, and stays on your computer |

Every worker is optional. The team uses whichever ones you have.

## Install

You need [Claude Code](https://claude.com/claude-code), Node.js 20 or newer, and at least one worker.

```
/plugin marketplace add Pharase/co-agent
/plugin install co-agent@co-agent
/co-agent:setup
```

When you install it in a terminal, Claude Code shows an on/off choice for each agent. All start on. From a script: `claude plugin install co-agent@co-agent --config use_codex=false` (`use_copilot`, `use_antigravity`, `use_codegpt`, `use_claude_b`, `use_local`, or `use_all` for every agent at once). `balance_gap` sets how far apart the two Claude accounts may be (see [Balance](#balance-claude-a-and-claude-b)).

`setup` checks which workers are installed and guides you through signing in to them.

## Use

Ask as usual: "build the export page with the team", "have codex and copilot review this diff". Or start it directly with `/co-agent:team <task>`.

The plugin also starts a local MCP server, `workers`, with three tools: `local_agent`, `run_worker` and `worker_status`. Claude uses it for short jobs, and the command line for long or parallel ones.

Some prompts to try:

- "Add CSV export to the report page with the team. Codex writes it, Copilot reviews it."
- "Ask Codex and Copilot, read-only, to review my uncommitted changes, then tell me which findings are real."
- "Use the local agent to run `npm test` and report only the failures."
- "Show the co-agent limits. Who should get the next big job?"

To use the team for every task, add this line to `~/.claude/CLAUDE.md`:

```
Before every task, use the co-agent:team skill.
```

## Limits

Before it hands out work, Claude checks what every agent has left. The check uses no quota. To see it yourself, look at the band above your prompt, open the panel with `/co-agent-limits`, or ask "show the co-agent limits" for the same numbers as text.

The band is one line with the highest use of each agent that is on, for example `● Normal  Claude A 4%  Codex 64%  Copilot 81% ⚠`. A `⚠` means 75% or more is used, and `?` means the number could not be read. In a narrow window it takes more lines. **Refresh** checks again and **Details** opens the panel. `/co-agent-limits --band off` hides the band and `--band on` brings it back; other windows that are already open follow after a restart. Some windows may not show bands, such as the VS Code chat panel.

The panel lists the two Claude accounts first, then the other agents, then the ones not in use. It shows, for each agent, the subscription, how much is used, and when it resets. For Claude A and Claude B it also shows the signed-in account. The band and the panel refresh after a reply when their numbers are more than 5 minutes old, or with **Refresh**. They need a Claude Code version and window that support them.

- The agent with the most left gets the job. One that has used 75% or more goes last, and one that is used up is skipped.
- When **your own Claude account** reaches 75% of its 5-hour or weekly limit, a small hook adds a note to your prompt that only Claude sees. Claude then hands out everything it can and keeps to planning, security decisions and review.

| Agent | Where the number comes from |
|-------|-----------------------------|
| Claude A | Claude Code, after each reply |
| Claude B | Its last reply to a co-agent job |
| Codex | Its last session on this computer |
| Copilot | GitHub, through the `gh` CLI. This is an internal GitHub address, so it may stop working |
| Antigravity | `agy usage` |
| CodeGPT | An estimate: jobs sent from here, against the free plan's 10 a day |
| Local agent | No limit |

Antigravity and CodeGPT do not report a subscription name. A number that cannot be read shows as `unknown`. If you sign a Claude folder in to another account, its old number stays until the next reply. The account emails appear only in the panel, not in the text Claude reads. The last known numbers are kept in `~/.co-agent`, on your computer only.

## Balance Claude A and Claude B

When one Claude account has used over 5 points more than the other, new work goes to the one that used less, and the band says `● Balancing`. With Claude A at 10% and Claude B at 1%, Claude B gets every job it can do alone. When Claude B is ahead, it gets no new jobs until the gap is closed.

To change the 5 points, press **Change** beside **Balance gap** in the `/co-agent-limits` panel, or type:

```
/co-agent-limits --config balance=10
/co-agent-limits --config balance=off
```

- The same limits are compared: 5-hour with 5-hour, weekly with weekly. The one with the widest gap decides.
- The gap is a target, not a hard stop. Claude A always uses some of its own limit to plan and review, and one big job can move a number by more than 5 points.
- Claude B's number is from its last reply. If Claude B has never run, there is nothing to compare yet.
- The numbers are percentages of each account's own plan, so 5 points of a bigger plan is more work.
- From 75% on Claude A, saving mode takes over. A Claude B at 75% or more gets no extra work.

## Turn agents on or off

Open `/co-agent-limits` and press **Turn off** or **Turn on** beside an agent, or type:

```
/co-agent-limits --config all=off
/co-agent-limits --config all=on
/co-agent-limits --config codex=on copilot=off
```

`--config` alone lists who is on. `all` covers Claude B, Codex, Copilot, Antigravity, CodeGPT and the local agent; with all of them off, Claude works alone. It lists the balance gap too. The panel has a **Turn all off** button too. The change counts at once. An agent that is off gets no jobs: the plugin refuses them, even if Claude tries.

## Uninstall

Press **Uninstall plugin** at the bottom of the `/co-agent-limits` panel, or run:

```
claude plugin uninstall co-agent@co-agent
```

The button also deletes the saved limits in `~/.co-agent`; with the command, delete that folder yourself. Your agents, their logins and the Claude B folder stay. If you added the co-agent line to `~/.claude/CLAUDE.md` or copied `no-delete.rules` to `~/.codex/rules`, remove those by hand.

## What workers may do

By default, workers may edit files only in the project folder. Every brief also tells them not to push, commit, deploy or delete.

| Worker | Default limits | Runs commands |
|--------|----------------|---------------|
| Codex | Its own sandbox: writes in the project and temp folders | Yes |
| Copilot | File access limited to the project and temp folders; delete commands, `git push`, `git commit` and `gh` blocked | Yes, not sandboxed |
| Claude B | File edits limited to the project; delete commands, `git push`, `git commit` and `gh` blocked | Yes, not sandboxed |
| Antigravity | File edits limited to the project | No |
| Local agent | Reads and writes only in the project, never in `.git` | Only the exact commands in Claude's brief, and none after it wrote a file; deletes, commits and pushes blocked |
| CodeGPT | Asked to stay read-only; **nothing enforces it** | Possible |

- Blocked commands prevent accidents. They are not a security boundary: a script can still delete a file. Work in a git repository and review the diff.
- Codex may delete files inside the project. `/co-agent:setup` can install a rule that stops it.
- `--full-access` removes these limits. Claude is told to use it only when you ask. With Antigravity, its block list is then unreliable.
- **Your code goes to each worker's company** (OpenAI, GitHub, Google, CodeGPT, Anthropic) and uses your quota there. Only the local agent keeps it on your computer. Skip any worker that your employer or client does not allow.
- Use only accounts you are entitled to, and check each provider's terms, including Anthropic's on using more than one account. Do not share logins.

## Settings

| Variable | Meaning |
|----------|---------|
| `CO_AGENT_CLAUDE_B_DIR` | Claude B's config folder (default `~/.claude-b`) |
| `CO_AGENT_LOCAL_MODEL` | Ollama model for the local agent (default: the first installed one that can call tools) |
| `OLLAMA_URL` | Ollama's address (default `http://127.0.0.1:11434`) |
| `CO_AGENT_CODEGPT_DAILY` | CodeGPT uses a day (default 10, 0 = no limit) |
| `CO_AGENT_HOME` | Where the last known limits are kept (default `~/.co-agent`) |
| `CO_AGENT_<WORKER>_BIN` | Full path to a CLI that is not found: `CODEX`, `COPILOT`, `ANTIGRAVITY`, `CODEGPT`, `CLAUDE_B` |

## Troubleshooting

| Problem | Fix |
|---------|-----|
| A worker is `missing` or signed out | Run `/co-agent:setup` |
| `Ollama is not running` | Open Ollama yourself. Co-Agent never opens it for you |
| A worker is `off` | `/co-agent-limits --config <agent>=on` |
| A limit shows `unknown` | The worker still works. Claude and Codex numbers appear after their next reply |
| The panel does not open | Update Claude Code, or ask "show the co-agent limits" for text |

## Privacy and support

Co-Agent has no server, collects nothing and sends nothing to its author. What goes to each worker's company, and what stays on your computer, is in [PRIVACY.md](PRIVACY.md).

Questions, bugs and security concerns: [open an issue](https://github.com/Pharase/co-agent/issues). Leave out private code and account details.

## Development

```
claude --plugin-dir .
node --test tests/*.test.mjs
claude plugin test .
claude plugin validate . --strict
```

## License

MIT
