// What the node half answers and the tree reads. Plain data both ways, because it crosses a route and
// then a worker port.

export const PLUGIN_ID = 'worktree-manager'
export const WORKTREES_PATH = `/v1/p/${PLUGIN_ID}/worktrees`
export const REMOVE_PATH = `/v1/p/${PLUGIN_ID}/remove`

/** One changed path, against HEAD. `added` and `deleted` are null for an untracked or binary file,
 *  because git counts neither. */
export type ChangedFile = {
  path: string
  /** Two-letter porcelain code, such as ` M`, `A `, `??`. */
  status: string
  added: number | null
  deleted: number | null
}

export type TaskLink = { id: string; title: string }

export type Worktree = {
  path: string
  /** `null` when HEAD is detached. */
  branch: string | null
  head: string | null
  /** The repository's own checkout, which git cannot remove. */
  main: boolean
  locked: boolean
  /** Its folder is gone and git still has a record of it. */
  prunable: boolean
  lastCommit: { subject: string; at: number } | null
  files: ChangedFile[]
  /** More changed files than were sent. */
  filesTruncated: boolean
  additions: number
  deletions: number
  task: TaskLink | null
  /** Git could not read this worktree's status. */
  error: string | null
}

export type ProjectWorktrees = {
  projectId: string
  name: string
  path: string
  worktrees: Worktree[]
  /** Git could not list this project's worktrees at all. */
  error: string | null
}

export type WorktreesResponse = { projects: ProjectWorktrees[] }

export type RemoveRequest = { path: string; force: boolean }
