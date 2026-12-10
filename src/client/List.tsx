import { createEffect, For, on, Show } from 'solid-js'
import type { AcornBridge } from 'acorn-plugin-sdk'
import { Alert, Button, EmptyState, Icon, Inline, Section, SectionHeader, Stack, Text, Toolbar, TreeRow } from 'acorn-plugin-sdk/remote'
import type { Worktree } from '../wire.ts'
import { branchLabel, changeCount, model } from './model.ts'

// The rail's list region: every worktree, grouped by project. Opening the rail is what reads git, so
// the list loads on mount and again from the refresh button.

const glyph = (worktree: Worktree): string =>
  worktree.main ? 'house' : worktree.prunable ? 'folder-x' : worktree.task ? 'square-check' : 'git-branch'

/** What a collapsed row's tooltip says: the branch, and whether it has changes. */
const railLabel = (worktree: Worktree): string =>
  `${branchLabel(worktree)} · ${worktree.prunable ? 'missing' : changeCount(worktree)}`

export function List(props: { bridge: AcornBridge; collapsed?: boolean; projectId?: string }) {
  // The routed project stands for the workspace on screen. Switching workspace routes to one of its
  // projects, and this reads that workspace's worktrees.
  createEffect(on(() => props.projectId, (projectId) => {
    if (projectId) void model.load(props.bridge, projectId)
  }))
  // The host says when the column is at icon width. Only the rows keep a mark there; headers, the
  // toolbar and project labels have no room and go.
  return (
    <Show when={props.collapsed} fallback={<Expanded bridge={props.bridge} projectId={props.projectId} />}>
      <Show when={model.data()}>
        <Stack gap="none">
          <TreeRow collapsedIcon="table" label="All worktrees" selected={model.selected() === null} onPress={() => model.select(null)}>
            All worktrees
          </TreeRow>
          <For each={model.all()}>
            {(row) => (
              <TreeRow
                collapsedIcon={glyph(row.worktree)}
                label={railLabel(row.worktree)}
                selected={model.selected() === row.worktree.path}
                onPress={() => model.select(row.worktree.path)}
              >
                {branchLabel(row.worktree)}
              </TreeRow>
            )}
          </For>
        </Stack>
      </Show>
    </Show>
  )
}

function Expanded(props: { bridge: AcornBridge; projectId: string | undefined }) {
  const refresh = () => {
    if (props.projectId) void model.load(props.bridge, props.projectId)
  }
  return (
    <>
      <SectionHeader level="pane">Worktrees</SectionHeader>
      <Toolbar variant="actions" size="sm">
        <Button variant="ghost" size="sm" busy={model.loading()} disabled={!props.projectId} onPress={refresh}>
          <Icon name="refresh-cw" /> Refresh
        </Button>
      </Toolbar>

      <Show when={model.error()}>
        <Alert tone="danger">{model.error()}</Alert>
      </Show>

      <Show when={props.projectId} fallback={<EmptyState align="start" size="sm">Open a project to see its workspace’s worktrees.</EmptyState>}>
      <Show when={model.data()} fallback={<EmptyState align="start" size="sm" busy>Reading worktrees…</EmptyState>}>
        <Stack gap="row">
          <TreeRow selected={model.selected() === null} onPress={() => model.select(null)}>
            <Inline>
              <Icon name="table" />
              <Text>All worktrees</Text>
            </Inline>
          </TreeRow>
          <For each={model.data()?.projects}>
            {(project) => (
              <Section label={project.name} count={project.worktrees.length}>
                <Show when={project.error}>
                  <Text tone="danger" wrap>{project.error}</Text>
                </Show>
                <For each={project.worktrees}>
                  {(worktree) => (
                    <TreeRow
                      depth={1}
                      selected={model.selected() === worktree.path}
                      onPress={() => model.select(worktree.path)}
                      meta={worktree.prunable ? 'missing' : worktree.error ? 'unreadable' : changeCount(worktree)}
                    >
                      <Inline>
                        <Icon name={glyph(worktree)} />
                        <Text tone={worktree.prunable ? 'muted' : undefined}>{branchLabel(worktree)}</Text>
                      </Inline>
                    </TreeRow>
                  )}
                </For>
              </Section>
            )}
          </For>
          <Show when={model.data()?.projects.length === 0}>
            <EmptyState align="start" size="sm">No project in this workspace is a git repository.</EmptyState>
          </Show>
        </Stack>
      </Show>
      </Show>
    </>
  )
}
