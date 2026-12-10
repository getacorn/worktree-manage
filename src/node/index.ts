import { basename } from 'node:path'
import type { CoreServices, NodePlugin, PluginRequestContext, TaskRef } from 'acorn-plugin-types'
import { PLUGIN_ID, type ProjectWorktrees, type RemoveRequest, type Worktree, type WorktreesResponse } from '../wire.ts'
import { mergeChanges, parseLastCommit, parseNumstat, parseStatus, parseWorktreeList, samePath, type ListedWorktree } from './git.ts'

// The node half: list every worktree of the projects in one workspace, and remove one that no task
// owns. A worktree a task owns is removed by archiving the task, which the tree asks core for
// directly, so core's teardown, session stops and plugin cleanups all still run.

/** Enough for any change a person reviews by eye. The counts still cover every file. */
const MAX_FILES = 500
/** Worktrees described at once. Each costs three short git processes. */
const BATCH = 8

type Core = Pick<CoreServices, 'git' | 'tasks' | 'projects'>
type Checkout = { id: string; path: string }

const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status })

const firstLine = (text: string) => text.trim().split('\n')[0] ?? ''

async function git(core: Core, cwd: string, args: string[]) {
  try {
    return await core.git.git(args, { cwd })
  } catch (error) {
    return { code: 1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}

async function describe(core: Core, entry: ListedWorktree, tasks: readonly TaskRef[]): Promise<Worktree> {
  const task = tasks.find((candidate) => candidate.worktreePath && samePath(candidate.worktreePath, entry.path))
  const base: Worktree = {
    path: entry.path,
    branch: entry.branch,
    head: entry.head,
    main: entry.main,
    locked: entry.locked,
    prunable: entry.prunable,
    lastCommit: null,
    files: [],
    filesTruncated: false,
    additions: 0,
    deletions: 0,
    task: task ? { id: task.id, title: task.title } : null,
    error: null,
  }
  // A prunable worktree's folder is gone, so there is nothing to run git in.
  if (entry.prunable) return base
  const [status, numstat, log] = await Promise.all([
    git(core, entry.path, ['status', '--porcelain=v1', '-z']),
    git(core, entry.path, ['diff', 'HEAD', '--numstat', '-z']),
    git(core, entry.path, ['log', '-1', '--format=%ct%x00%s']),
  ])
  if (status.code !== 0) return { ...base, error: firstLine(status.stderr) || 'git status failed' }
  // A branch with no commits has no HEAD to diff against. Its files still show, uncounted.
  const files = mergeChanges(parseStatus(status.stdout), numstat.code === 0 ? parseNumstat(numstat.stdout) : new Map())
  return {
    ...base,
    lastCommit: log.code === 0 ? parseLastCommit(log.stdout) : null,
    files: files.slice(0, MAX_FILES),
    filesTruncated: files.length > MAX_FILES,
    additions: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
    deletions: files.reduce((sum, file) => sum + (file.deleted ?? 0), 0),
  }
}

/** The worktrees git lists for one checkout, `null` for a folder that is not a git repository, or
 *  git's complaint. A plain folder is a normal project, so it is skipped rather than reported. */
async function listed(core: Core, checkout: Checkout): Promise<ListedWorktree[] | string | null> {
  const result = await git(core, checkout.path, ['worktree', 'list', '--porcelain'])
  if (result.code !== 0 && /not a git repository/i.test(result.stderr)) return null
  if (result.code !== 0) return firstLine(result.stderr) || 'git worktree list failed'
  return parseWorktreeList(result.stdout).filter((entry) => !entry.bare)
}

/** Two projects can point at one folder. Git would list the same worktrees twice. */
const distinct = (all: readonly Checkout[]): Checkout[] => {
  const seen = new Set<string>()
  return all.filter((checkout) => !seen.has(checkout.path) && Boolean(seen.add(checkout.path)))
}

/** Every project folder on the node, for re-finding a worktree to remove. */
const everyCheckout = async (core: Core): Promise<Checkout[]> => distinct(await core.projects.checkouts())

/** The folders of the workspace this project belongs to, which is the workspace the reader is in. */
async function workspaceCheckouts(core: Core, projectId: string): Promise<{ id: string; name: string; path: string }[]> {
  const project = await core.projects.byId(projectId)
  if (!project) return []
  const members = await core.projects.byWorkspace(project.workspaceId)
  const named = new Map(members.map((member) => [member.id, member.name]))
  return distinct(members.flatMap((member) => (member.path ? [{ id: member.id, path: member.path }] : [])))
    .map((checkout) => ({ ...checkout, name: named.get(checkout.id) ?? basename(checkout.path) }))
}

async function listProject(
  core: Core,
  checkout: { id: string; name: string; path: string },
  tasks: readonly TaskRef[],
): Promise<ProjectWorktrees | null> {
  const head = { projectId: checkout.id, name: checkout.name, path: checkout.path }
  const entries = await listed(core, checkout)
  if (entries === null) return null
  if (typeof entries === 'string') return { ...head, worktrees: [], error: entries }
  const worktrees: Worktree[] = []
  for (let i = 0; i < entries.length; i += BATCH) {
    worktrees.push(...await Promise.all(entries.slice(i, i + BATCH).map((entry) => describe(core, entry, tasks))))
  }
  // The checkout first, then the most recently worked on.
  worktrees.sort((a, b) => Number(b.main) - Number(a.main) || (b.lastCommit?.at ?? 0) - (a.lastCommit?.at ?? 0))
  return { ...head, worktrees, error: null }
}

/** The worktrees of every git project in the workspace that `projectId` belongs to. */
export async function listWorkspace(core: Core, projectId: string): Promise<WorktreesResponse> {
  const [all, tasks] = await Promise.all([workspaceCheckouts(core, projectId), core.tasks.active()])
  const projects: ProjectWorktrees[] = []
  // One project at a time, so a workspace with many projects runs a bounded number of git processes.
  for (const checkout of all) {
    const listing = await listProject(core, checkout, tasks)
    if (listing) projects.push(listing)
  }
  return { projects: projects.sort((a, b) => a.name.localeCompare(b.name)) }
}

/**
 * Remove one worktree, re-found from git rather than trusted from the request, so the path a caller
 * sends can only ever name a worktree git already lists for a project on this node.
 */
export async function remove(core: Core, request: RemoveRequest): Promise<Response> {
  const tasks = await core.tasks.active()
  for (const checkout of await everyCheckout(core)) {
    const entries = await listed(core, checkout)
    if (!Array.isArray(entries)) continue
    const entry = entries.find((candidate) => samePath(candidate.path, request.path))
    if (!entry) continue
    if (entry.main) return fail(409, 'main_checkout', 'This is the project’s own checkout. Git cannot remove it.')
    const task = tasks.find((candidate) => candidate.worktreePath && samePath(candidate.worktreePath, entry.path))
    if (task) return fail(409, 'owned_by_task', `This worktree belongs to the task “${task.title}”. Archive the task to remove it.`)
    // A prunable entry has no folder, and `worktree remove` refuses one. Pruning clears every such
    // record in this repository, all of which are already gone from disk.
    const args = entry.prunable
      ? ['worktree', 'prune']
      : ['worktree', 'remove', ...(request.force ? ['--force'] : []), entry.path]
    const result = await git(core, checkout.path, args)
    if (result.code !== 0) return fail(409, 'git_refused', firstLine(result.stderr) || 'git could not remove the worktree')
    return Response.json({ ok: true })
  }
  return fail(404, 'not_found', 'No project on this node has that worktree.')
}

const parseRemove = (body: unknown): RemoveRequest | null => {
  if (!body || typeof body !== 'object') return null
  const { path, force } = body as Record<string, unknown>
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 4096) return null
  return { path, force: force === true }
}

export function handler(core: Core) {
  return async (request: Request, context: PluginRequestContext): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url)
    if (request.method === 'GET' && pathname === '/worktrees') {
      // The routed project says which workspace the reader is in. The node has no other way to know.
      const projectId = searchParams.get('project')
      if (!projectId) return fail(400, 'bad_request', 'Say which project the reader is looking at: ?project=<id>.')
      return Response.json(await listWorkspace(core, projectId))
    }
    if (request.method === 'POST' && pathname === '/remove') {
      // Deleting a folder is a person's call. An agent's task credential reaches plugin routes too.
      if (context.principal.kind !== 'device') return fail(403, 'forbidden', 'Only a paired device can remove a worktree.')
      const body = parseRemove(await request.json().catch(() => null))
      if (!body) return fail(400, 'bad_request', 'Send { path, force } with an absolute path.')
      return remove(core, body)
    }
    return fail(404, 'not_found', 'Not found')
  }
}

const plugin: NodePlugin = {
  name: PLUGIN_ID,
  init(ctx) {
    ctx.routes.fetch(handler(ctx.core))
  },
}

export default plugin
