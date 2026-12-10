import { createMemo, createRoot, createSignal } from 'solid-js'
import type { AcornBridge } from 'acorn-plugin-sdk'
import { WORKTREES_PATH, type ProjectWorktrees, type Worktree, type WorktreesResponse } from '../wire.ts'

// What the list and the detail share. The host mounts the two rail regions as two trees, and one
// worker serves both, so module scope is the shared state. Each mount brings its own bridge, and a
// read uses whichever mount asked.

export type Listed = { project: ProjectWorktrees; worktree: Worktree }

export const model = createRoot(() => {
  const [data, setData] = createSignal<WorktreesResponse | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [selected, setSelected] = createSignal<string | null>(null)

  const all = createMemo<Listed[]>(() =>
    (data()?.projects ?? []).flatMap((project) => project.worktrees.map((worktree) => ({ project, worktree }))))
  // A selection whose worktree has gone after a refresh falls back to the overview.
  const current = createMemo(() => all().find((row) => row.worktree.path === selected()) ?? null)

  // One read per project at a time. The project names the workspace, so a switch to another workspace
  // starts a new read, and whichever read was asked for last is the only one allowed to land.
  let inflight: { projectId: string; done: Promise<void> } | null = null
  const load = (bridge: AcornBridge, projectId: string): Promise<void> => {
    if (inflight?.projectId === projectId) return inflight.done
    const current = () => inflight?.projectId === projectId
    const done = (async () => {
      setLoading(true)
      try {
        const body = await bridge.api.get<WorktreesResponse>(`${WORKTREES_PATH}?project=${encodeURIComponent(projectId)}`)
        if (!current()) return
        setData(body)
        setError(null)
      } catch (failure) {
        if (current()) setError(failure instanceof Error ? failure.message : String(failure))
      } finally {
        if (current()) {
          setLoading(false)
          inflight = null
        }
      }
    })()
    inflight = { projectId, done }
    return done
  }

  return { data, loading, error, selected, select: setSelected, all, current, load }
})

/** `3 changed`, or `clean`. A trailing `+` means the node sent only the first files. */
export const changeCount = (worktree: Worktree): string =>
  worktree.files.length === 0 ? 'clean' : `${worktree.files.length}${worktree.filesTruncated ? '+' : ''} changed`

export const branchLabel = (worktree: Worktree): string =>
  worktree.branch ?? (worktree.head ? `detached at ${worktree.head.slice(0, 7)}` : 'detached')

export const folderName = (path: string): string => path.replace(/\/+$/, '').split('/').pop() ?? path

/** A coarse age, which is all a list of worktrees needs to show which ones have gone stale. */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 60) return `${days}d ago`
  return `${Math.round(days / 30)}mo ago`
}

/** `1 file`, `3 files`. */
export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`

export const message = (failure: unknown): string => (failure instanceof Error ? failure.message : String(failure))
