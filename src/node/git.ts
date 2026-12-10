import type { ChangedFile } from '../wire.ts'

// Pure parsers over git's machine-readable output. Every command here is asked for its porcelain or
// `-z` form, so a path with a space, a tab or a newline in it is still one path.

export type ListedWorktree = {
  path: string
  head: string | null
  branch: string | null
  main: boolean
  bare: boolean
  locked: boolean
  prunable: boolean
}

/** `git worktree list --porcelain`. Git always lists the repository's own checkout first. */
export function parseWorktreeList(output: string): ListedWorktree[] {
  const entries: ListedWorktree[] = []
  for (const block of output.split(/\n\n+/)) {
    const lines = block.split('\n').filter(Boolean)
    const first = lines[0]
    if (!first?.startsWith('worktree ')) continue
    const entry: ListedWorktree = {
      path: first.slice('worktree '.length),
      head: null,
      branch: null,
      main: entries.length === 0,
      bare: false,
      locked: false,
      prunable: false,
    }
    for (const line of lines.slice(1)) {
      if (line.startsWith('HEAD ')) entry.head = line.slice(5)
      else if (line.startsWith('branch ')) entry.branch = line.slice(7).replace(/^refs\/heads\//, '')
      else if (line === 'bare') entry.bare = true
      else if (line === 'locked' || line.startsWith('locked ')) entry.locked = true
      else if (line === 'prunable' || line.startsWith('prunable ')) entry.prunable = true
    }
    entries.push(entry)
  }
  return entries
}

/** `git status --porcelain=v1 -z`: path to two-letter code. A rename or copy carries its old path as
 *  the next record, which is skipped. */
export function parseStatus(output: string): Map<string, string> {
  const records = output.split('\0')
  const status = new Map<string, string>()
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!
    if (record.length < 4) continue
    const code = record.slice(0, 2)
    status.set(record.slice(3), code)
    if (code[0] === 'R' || code[0] === 'C') i++
  }
  return status
}

/** `git diff --numstat -z`: path to line counts. A binary file reports `-` for both, kept as null. A
 *  rename has an empty path field followed by the old and new paths as their own records. */
export function parseNumstat(output: string): Map<string, { added: number | null; deleted: number | null }> {
  const records = output.split('\0')
  const counts = new Map<string, { added: number | null; deleted: number | null }>()
  const count = (value: string | undefined) => (value === undefined || value === '-' ? null : Number(value))
  for (let i = 0; i < records.length; i++) {
    const [added, deleted, path] = records[i]!.split('\t')
    if (path === undefined) continue
    let key = path
    if (key === '') {
      key = records[i + 2] ?? ''
      i += 2
    }
    if (key) counts.set(key, { added: count(added), deleted: count(deleted) })
  }
  return counts
}

/** Everything that differs from HEAD: the status names the files, numstat counts their lines. */
export function mergeChanges(
  status: Map<string, string>,
  numstat: Map<string, { added: number | null; deleted: number | null }>,
): ChangedFile[] {
  const paths = new Set([...status.keys(), ...numstat.keys()])
  return [...paths].sort().map((path) => ({
    path,
    status: status.get(path) ?? ' M',
    added: numstat.get(path)?.added ?? null,
    deleted: numstat.get(path)?.deleted ?? null,
  }))
}

/** `git log -1 --format=%ct%x00%s`, or null for a branch with no commits. */
export function parseLastCommit(output: string): { subject: string; at: number } | null {
  const [at, subject] = output.trim().split('\0')
  const seconds = Number(at)
  return at && Number.isFinite(seconds) ? { subject: subject ?? '', at: seconds * 1000 } : null
}

/** Paths compared the way they are written, less a trailing slash, since both sides are absolute
 *  paths git or acorn wrote down.
 *
 *  ponytail: no symlink resolution, because the node half has no filesystem grant. A task whose
 *  recorded worktree path runs through a symlink (macOS `/tmp` is one) shows as having no task. If
 *  that turns up for real, resolve each task's path with `git rev-parse --show-toplevel` instead. */
export const samePath = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
