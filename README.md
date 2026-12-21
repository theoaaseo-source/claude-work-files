# work-files

A Claude Code plugin that shows a band above the prompt with the files Claude created or edited in your sessions. Click a file name to open it in its default app (Word, Excel, Hangul, Notepad...), or press 폴더 to show it in Explorer. The list (latest 50) is kept between sessions. Windows only.

- Collapsed: the three latest files in one row, and a 목록 button.
- Expanded: the latest ten, each with its folder and a 폴더 button; 비우기 clears the list.
- `/work-files` toggles the list.

Files Claude writes with Write, Edit or NotebookEdit are always listed. Files made by scripts or MCP tools (PowerShell, Python, document tools) are caught by comparing recently modified files before and after each call, using the Everything command-line tool `es.exe`. Install Everything and es.exe for that, and set its path in the plugin settings if it is not on PATH. Files you save yourself while such a call runs can show up too. Temp folders, `.claude`, `.git`, `__pycache__` and Office lock files (`~$`) are skipped.

## Install

At the prompt of a terminal session:

```
/plugin install work-files --marketplace theoaaseo-source/claude-work-files
```

Answer `y` to add the marketplace, then pick a scope (user: every session).

From a shell:

```
claude plugin install work-files --marketplace theoaaseo-source/claude-work-files
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `theoaaseo-source/claude-work-files`, then Add plugin.

## Settings

- Everything CLI path: full path to `es.exe`. Empty: `es.exe` on PATH.
- Work folder: in a session opened inside this folder, the whole folder is watched. Empty: the session's own folder.
