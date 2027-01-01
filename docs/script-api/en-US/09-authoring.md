# Write and update Markdown tutorials

Choose **New tutorial** and enter `camp-tips`. Starting from a member page prefills its heading and link. Write Markdown on the left and preview it on the right. Save with `Ctrl+S`, then search by heading or body text.

## Try a page

Use a level-one heading. API links use the full name at the top of a reference page. Tutorial links use sibling filenames. Fence code with three backticks and a `ts` or `js` hint.

```md
# Camp waypoints

Start with [first spawn](01-start.md), then check [teleport options](#api/Entity.teleport).

- Is the destination safe?
- Should the player keep their velocity?
```

Follow links after saving. Referenced members also link back to your tutorial. Use `Alt+Left` and `Alt+Right` for history, `Ctrl+F` for search. The preview renders content only. External links, images, raw HTML and execution are disabled.

## Files and updates

- The folder button opens `script-docs/en-US` under the application user data directory. The Chinese locale uses `script-docs/zh-CN`. Tutorials stay on this computer and are excluded from mod exports.
- Save UTF-8 with a lowercase `.md` suffix. Use 1 to 64 lowercase letters, digits, underscores or hyphens starting with a letter or digit. Avoid reserved system names. Limits including bundled pages are 128 KiB per page, 128 pages and 4 MiB per language.
- Editing a bundled tutorial creates a local copy. Move that copy out of the folder to restore the original. Add or edit files in an external editor. The open browser checks for changes about every 2.5 seconds and has a refresh button.
- External changes block conflicting saves. Copy the draft, reopen the page and merge. Choose a fresh filename for a separate tutorial.
