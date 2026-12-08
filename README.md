# msg-usage

A Claude Code mod that shows plan usage the way the claude-usage-ext browser extension does on claude.ai, using only numbers the engine reports:

- A small meter card with the 5-hour (`5h`) and weekly (`7d`) plan windows: a bar and a percentage each. Bars are green, amber from 70% and red from 90%. A window whose reset time has passed shows 0%, and one the engine has not reported shows `–`.
  - Desktop app Code tab, and the terminal's fullscreen layout: the card floats above the right edge of the message box.
  - Terminal main-screen layout and mobile: the card stands right-aligned above the prompt.
- Under each message you send: how much that reply moved each window and the tokens its model requests processed (input, output and cache together), for example `+1% 5h · +0% 7d · 52k token`.

The percentage change is account-wide, so other chats running at the same time are included. Plan percentages arrive as whole numbers, so a single reply usually moves them by 0 or 1. A reply that opens a new 5-hour window is charged that window's percentage; a window that cannot be compared shows `–`. A prompt sent more than once in a session (such as "davam et") gets no line, because its rows cannot be told apart. Messages from before the mod loaded have no line.

Mods run in Claude Code sessions only (terminal and the desktop app's Code tab). Chats and Projects on claude.ai are covered by the browser extension, not by this mod. Nothing draws in the desktop app's Chat tab.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install msg-usage --marketplace mursel05/msg-usage
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session, the desktop app's Code tab included).

From a shell:

```
claude plugin install msg-usage --marketplace mursel05/msg-usage
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `mursel05/msg-usage`, then Add plugin.

The repository is private: the install works only for GitHub accounts with read access, on a machine that already has a git credential for github.com (an SSH key, or `gh auth login` then `gh auth setup-git`).

## Develop

Run `claude --plugin-dir <path-to-this-folder>`, or name the folder in `CLAUDE_CODE_PLUGIN_DIRS` in the `env` block of `~/.claude/settings.json`. Check it with `claude plugin validate .` and `claude plugin test .`.
