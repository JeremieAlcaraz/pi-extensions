# pi-extensions

Extensions I build for [Pi](https://github.com/badlogic/pi-mono), the terminal coding agent I use every day. They turn Pi into my main work surface: issue tracking, Gitea workflows, remote control from Telegram, parallel worktrees.

## Extensions

| Extension | What it does |
|---|---|
| [pi-work-graph](extensions/pi-work-graph) | A temporary panel inside Pi that shows the project's issues, epics and dependencies from Gitea, federated across repositories, with keyboard navigation |
| [pi-gitea](packages/pi-gitea) | Six Gitea skills with guarded helpers: write issues and epics, batch-create backlogs, claim and close work with idempotency keys and drift checks |
| [pi-telegram-channel](packages/pi-telegram-channel) | A Pi package plus a standalone Telegram daemon: talk to an attached Pi session or to isolated workers from your phone, with allowlists, health checks and media |
| [pi-links](extensions/pi-links) | Filterable list of every link and file cited in Pi's last replies; opens them in the right place and routes review feedback back to the session |
| [pi-worktree-fork](extensions/pi-worktree-fork) | Creates or picks a Worktrunk worktree, opens a tmux window there and forks the current conversation into it |
| [pi-session-reload](extensions/pi-session-reload) | Lets the agent reload skills, prompts and extensions in the same session when explicitly asked |
| [pi-extensions-manager](extensions/pi-extensions-manager) | Enable and disable extensions from inside the Pi TUI, without leaving the session |
| [pi-auto-title](extensions/pi-auto-title) | Names Pi sessions and terminal windows after the current task, using a small model |
| [pi-dollar-skill-invoker](extensions/pi-dollar-skill-invoker) | Type `$` to autocomplete and run skills, alongside other editor extensions |

Most documentation is in French, the code and tests in English. Several extensions target my own setup (Gitea instance, local paths); treat them as working references rather than drop-in packages.

## Try one

```bash
pi -e ./extensions/pi-links/index.ts
```

Extensions with a `package.json` need `npm ci` in their folder first.

## License

[MIT](LICENSE)
