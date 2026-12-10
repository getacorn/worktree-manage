import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PluginRequestContext } from 'acorn-plugin-types'
import { handler, listWorkspace } from './index.ts'

// The node half against real git, so the parsers meet git's actual output: a modified file, an
// untracked one, a staged rename, and a worktree a task owns. Beside the repository, the workspace
// holds a plain folder, and another workspace holds a second repository.

let root: string
let main: string
let loose: string
let owned: string
let plain: string
let elsewhere: string

const run = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })

const core = {
  git: {
    git: async (args: readonly string[], opts: { cwd: string }) => {
      try {
        return { code: 0, stdout: execFileSync('git', args, { cwd: opts.cwd, encoding: 'utf8', stdio: 'pipe' }), stderr: '' }
      } catch (error) {
        const failure = error as { status: number; stdout?: string; stderr?: string }
        return { code: failure.status, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' }
      }
    },
  },
  projects: {
    checkouts: async () => [{ id: 'project-1', path: main }, { id: 'project-2', path: main }, { id: 'plain', path: plain }, { id: 'other', path: elsewhere }],
    byId: async (id: string) => (id === 'gone' ? null : { id, name: 'Demo', workspaceId: id === 'other' ? 'workspace-2' : 'workspace-1' }),
    byWorkspace: async (workspaceId: string) => workspaceId === 'workspace-1'
      ? [
        { id: 'project-1', name: 'Demo', path: main, workspaceId },
        { id: 'project-2', name: 'Demo again', path: main, workspaceId },
        { id: 'plain', name: 'Notes', path: plain, workspaceId },
        { id: 'unclone', name: 'Not cloned', path: null, workspaceId },
      ]
      : [{ id: 'other', name: 'Other', path: elsewhere, workspaceId }],
  },
  tasks: {
    active: async () => [{ id: 'task-1', title: 'Owned work', worktreePath: owned }],
  },
} as unknown as Parameters<typeof listWorkspace>[0]

const device = { principal: { kind: 'device', userId: 'owner' } } as PluginRequestContext
const agent = { principal: { kind: 'internal', scope: 'task', userId: 'owner' } } as PluginRequestContext

const post = (context: PluginRequestContext, body: unknown) =>
  handler(core)(new Request('http://node/remove', { method: 'POST', body: JSON.stringify(body) }), context)

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-manager-')))
  main = join(root, 'main')
  loose = join(root, 'loose')
  owned = join(root, 'owned')
  plain = join(root, 'plain')
  elsewhere = join(root, 'elsewhere-repo')
  mkdirSync(plain)
  execFileSync('git', ['init', '-q', '-b', 'main', elsewhere])
  execFileSync('git', ['init', '-q', '-b', 'main', main])
  run(main, 'config', 'user.email', 'test@example.com')
  run(main, 'config', 'user.name', 'Test')
  writeFileSync(join(main, 'a.txt'), 'one\ntwo\n')
  run(main, 'add', '.')
  run(main, 'commit', '-q', '-m', 'first')
  run(main, 'worktree', 'add', '-q', '-b', 'loose-branch', loose)
  run(main, 'worktree', 'add', '-q', '-b', 'owned-branch', owned)
  writeFileSync(join(loose, 'a.txt'), 'one\nchanged\nthree\n')
  writeFileSync(join(loose, 'new file.txt'), 'hello\n')
  run(owned, 'mv', 'a.txt', 'b.txt')
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('listing', () => {
  it('lists only the git folders of the reader\'s workspace, each once', async () => {
    const { projects } = await listWorkspace(core, 'project-2')
    expect(projects.map((project) => project.path)).toEqual([main])
    expect((await listWorkspace(core, 'other')).projects.map((project) => project.path)).toEqual([elsewhere])
    expect((await listWorkspace(core, 'gone')).projects).toEqual([])
  })

  it('puts the checkout first, counts changes, and links tasks', async () => {
    const { projects } = await listWorkspace(core, 'project-1')
    expect(projects).toHaveLength(1)
    const [project] = projects
    expect(project?.worktrees[0]).toMatchObject({ path: main, branch: 'main', main: true, files: [] })

    const byPath = new Map(project?.worktrees.map((worktree) => [worktree.path, worktree]))
    expect(byPath.get(loose)).toMatchObject({
      branch: 'loose-branch',
      task: null,
      additions: 2,
      deletions: 1,
      files: [
        { path: 'a.txt', status: ' M', added: 2, deleted: 1 },
        { path: 'new file.txt', status: '??', added: null, deleted: null },
      ],
    })
    expect(byPath.get(owned)).toMatchObject({
      task: { id: 'task-1', title: 'Owned work' },
      files: [{ path: 'b.txt', status: 'R ', added: 0, deleted: 0 }],
    })
  })
})

describe('removing', () => {
  it('refuses an agent credential before it reads anything', async () => {
    expect((await post(agent, { path: loose, force: true })).status).toBe(403)
  })

  it('refuses the checkout, a task-owned worktree, and a path git does not list', async () => {
    expect(await (await post(device, { path: main })).json()).toMatchObject({ error: { code: 'main_checkout' } })
    expect(await (await post(device, { path: owned, force: true })).json()).toMatchObject({ error: { code: 'owned_by_task' } })
    expect((await post(device, { path: join(root, 'elsewhere') })).status).toBe(404)
    expect(existsSync(owned)).toBe(true)
  })

  it('leaves a dirty worktree alone without force, and removes it with force', async () => {
    const refused = await post(device, { path: loose })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ error: { code: 'git_refused' } })
    expect(existsSync(loose)).toBe(true)

    expect((await post(device, { path: loose, force: true })).status).toBe(200)
    expect(existsSync(loose)).toBe(false)
    expect(run(main, 'branch', '--list', 'loose-branch')).toContain('loose-branch')
  })

  it('clears the record of a worktree whose folder is gone', async () => {
    const gone = join(root, 'gone')
    run(main, 'worktree', 'add', '-q', '-b', 'gone-branch', gone)
    rmSync(gone, { recursive: true, force: true })
    const listed = (await listWorkspace(core, 'project-1')).projects[0]?.worktrees.find((worktree) => worktree.path === gone)
    expect(listed).toMatchObject({ prunable: true })

    expect((await post(device, { path: gone })).status).toBe(200)
    expect(run(main, 'worktree', 'list', '--porcelain')).not.toContain(gone)
  })
})
