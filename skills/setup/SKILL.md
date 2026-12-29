---
name: setup
description: Set up or repair the co-agent team - check which workers (Codex, GitHub Copilot, Antigravity, CodeGPT, second Claude account, local Ollama model) are installed and signed in, and walk the user through the missing ones. Use after installing the co-agent plugin, or when a worker is missing, signed out or not replying.
disable-model-invocation: true
---

# Co-agent setup

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/co-agent.mjs" doctor`. If `node` is missing, ask the user to install Node.js 20 or newer first.
2. Show the result. A worker marked `off` was switched off by the user: leave it, and say it can be switched on in the `/co-agent-limits` panel, or with `/co-agent-limits --config <agent>=on` (`all=on` for every agent). Only the user does that. No single worker is required; one is enough. Ask which of the missing ones the user wants.
3. For each one they want, give the steps below. Ask before installing anything. Sign-ins open a browser or prompt, so the **user** runs them in their own terminal. Never ask for passwords, tokens or codes.
4. Tell the user that the next check sends one tiny question to every installed worker, then run `doctor --ping`. Every wanted worker should say `ready`.

| Worker | Install | Sign in |
|--------|---------|---------|
| codex | `npm i -g @openai/codex`, or the ChatGPT/Codex extension in VS Code | `codex login` |
| copilot | `npm i -g @github/copilot` | run `copilot`, then `/login` |
| antigravity | the CLI from https://antigravity.google | `agy login` |
| codegpt | CodeGPT extension in VS Code | in the extension; VS Code must stay open |
| claude-b | Claude Code itself | below |
| local | Ollama from https://ollama.com, then a model that can call tools: `ollama pull <model>` | none; Ollama must be running |

**Claude B** is a second Claude account that the user is entitled to use, for example a work account next to a personal one. It lives in its own config folder:

- macOS / Linux: `CLAUDE_CONFIG_DIR="$HOME/.claude-b" claude`
- Windows PowerShell: `$env:CLAUDE_CONFIG_DIR="$HOME\.claude-b"; claude`

Then `/login` with the second account and `/exit`. For another folder, set `CO_AGENT_CLAUDE_B_DIR`. In PowerShell, open a new window afterwards, or the variable stays set.

**Local agent:** ask how much memory the computer has and suggest a tool-calling model that fits from https://ollama.com/search?c=tools (roughly: 4B parameters for 8 GB, 8B for 16 GB). Without a setting it uses the first installed model that can call tools; `CO_AGENT_LOCAL_MODEL` picks another.

**MCP server:** the plugin registers it as `workers`; nothing to install. `/mcp` shows it. If it is not connected, check that `node` is on the PATH and restart Claude Code.

**CLI in an unusual place:** set `CO_AGENT_<WORKER>_BIN` to its full path, e.g. `CO_AGENT_CODEX_BIN`, or `CO_AGENT_CLAUDE_B_BIN` for Claude.

**Optional, always on:** Claude starts the team when a task fits. If the user wants it for every task, offer to add this line to `~/.claude/CLAUDE.md`: `Before every task, use the co-agent:team skill.`

**Limits:** run `node "${CLAUDE_PLUGIN_ROOT}/scripts/co-agent.mjs" limits` to show what each worker has left. Copilot's number needs the GitHub CLI (`gh auth login`) on the same GitHub account. CodeGPT's is a count against the free plan's 10 a day; on another plan set `CO_AGENT_CODEGPT_DAILY` (0 = no limit).

**Optional, Codex delete guard:** Codex may delete files inside the project. `${CLAUDE_PLUGIN_ROOT}/rules/no-delete.rules` makes it refuse. Offer to copy it to `~/.codex/rules/`, and say that it also affects the user's own Codex sessions.
