# Privacy

Co-Agent runs on your computer. It has no server, no analytics and no tracking, and its author receives nothing.

## What leaves your computer

Only what a worker needs for a job that Claude hands to it: the brief and the project files that worker reads. It goes through that worker's own program, signed in with your account, to:

| Worker | Company | Policy |
|--------|---------|--------|
| Codex | OpenAI | https://openai.com/policies/privacy-policy |
| GitHub Copilot | GitHub | https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement |
| Antigravity | Google | https://policies.google.com/privacy |
| CodeGPT | CodeGPT | See the CodeGPT extension's own policy |
| Claude B | Anthropic | https://www.anthropic.com/legal/privacy |
| Local agent | None, unless you point `OLLAMA_URL` to another computer or choose an Ollama cloud model | https://ollama.com/privacy |

Those companies decide how long they keep it. A worker that you switch off gets nothing.

The limits check also asks GitHub (through `gh`) and Google (through `agy usage`) how much of your own quota is left. It sends no project content.

## What stays on your computer

- `~/.co-agent`: the last known usage percentages and reset times, and the times of CodeGPT jobs. No code, prompts or emails.
- Your on/off choices, in Claude Code's settings.
- The `/co-agent-limits` panel shows the email of each signed-in Claude account. It is read when the band or the panel refreshes, is kept only in that session's panel data, and is not shown in the band or in the text Claude reads.
- To read Codex's limits, Co-Agent opens Codex's latest session files on this computer and uses only the limit numbers and plan name.

Co-Agent never reads or stores passwords or tokens.

## Delete it

Use **Uninstall plugin** in the panel, or uninstall the plugin and delete `~/.co-agent`.

## Questions

Open an issue: https://github.com/Pharase/co-agent/issues
