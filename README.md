# Worktree manager

An acorn plugin that lists the git worktrees of the projects in your current workspace, including
worktrees made outside acorn, and removes the ones you no longer want.

Click **Worktrees** in the left rail. The icon only appears in a workspace that has at least one
project that is a git repository. The plugin runs `git worktree list` in each of that workspace's
project folders, skips folders that aren't git repositories, and shows:

- A list grouped by project, with each worktree's branch and how many files it has changed.
- An overview table of every worktree: branch, project, changes with added and removed line counts,
  last commit age, linked task, and folder.
- For one worktree: its folder with a copy button, HEAD, last commit, linked task, and a table of
  uncommitted files with their `+` and `−` line counts.

Each worktree also offers these actions:

- **Open task** goes to the acorn task that owns the worktree.
- **Remove worktree** runs `git worktree remove` for a worktree no task owns. A worktree whose folder
  is already gone is cleared with `git worktree prune`.
- **Remove worktree and task** archives the owning task through acorn's own archive call, so its
  teardown script, session stops, and plugin cleanups run as they would from the task itself. You can
  restore the task from the Archive.

Removal keeps the branch. If the worktree has uncommitted changes, the confirmation asks you to tick
**Discard uncommitted changes** first. The project's own checkout can't be removed.

## Requirements

The plugin relies on three acorn host features: `bridge.ui.openTask`, the `requiresGitProject` rail
source flag, and the collapsed and padded forms of a tree-drawn rail source. All three are on acorn's
`main`. An older acorn still loads the plugin. It shows the rail icon in every workspace and the
**Open task** button reports an error.

`acorn-plugin-sdk` and `acorn-plugin-types` aren't on npm, so `packs/` holds packed copies of
both, at SDK 1.3.0. To move to a newer SDK, pack both from an Acorn checkout with
`pnpm --filter acorn-plugin-sdk pack` and `pnpm --filter acorn-plugin-types pack`, replace the files in
`packs/`, and update the file names in `package.json` and `pnpm-workspace.yaml`. Then run `pnpm install`.

## Build and install

```sh
pnpm install
pnpm check   # types, tests, build
```

The build writes `dist/`, which holds `node.js`, `client.js`, and a copy of `acorn-plugin.json`.
Install `dist/`, not this folder: in acorn, open **Settings > Plugins > Installed**, choose
**Install…**, and pick the `dist` folder. A local install is a symlink, so to run a later build, turn the
plugin's **Enabled** switch off and on, or turn on **Development mode** on its **Permissions** tab.

## Permissions

| Grant | Why |
| --- | --- |
| `git` | List worktrees and read their status, diff counts, and last commit. |
| `projects:read` | Find the folders of the current workspace's projects, and every project folder when re-checking a removal. |
| `tasks` | Match a worktree to the active task that owns it. |
| `core.tasks:read` | Let the tree go to a task. |
| `core.tasks:write` | Archive a task when you remove its worktree. |

The remove route accepts only a paired device, never an agent's task credential. It re-reads
`git worktree list` for every project and acts only on a path git reports, so a request can't name an
arbitrary folder.

## Limits

- The list refreshes when the rail opens, from **Refresh**, and after a removal. It doesn't follow
  changes live.
- Untracked files are listed without line counts, because git doesn't count them.
- A worktree lists at most 500 changed files. The totals still count every file.
- Task matching compares paths as written, so a task whose recorded path runs through a symlink, such
  as macOS `/tmp`, shows no task.
