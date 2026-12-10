import { createSignal, For, Show } from 'solid-js'
import type { AcornBridge } from 'acorn-plugin-sdk'
import {
  Alert, Button, CopyButton, EmptyState, Facts, Heading, Icon, Inline, Section, Stack, Table, TableCell, TableHead,
  TableRow, Text, Toolbar,
} from 'acorn-plugin-sdk/remote'
import type { ChangedFile, Worktree } from '../wire.ts'
import { ago, branchLabel, folderName, message, model, plural, type Listed } from './model.ts'
import { RemoveModal } from './RemoveModal.tsx'

// The rail's detail region. With nothing picked it is the overview table the list only summarises;
// with a worktree picked it is that worktree's facts, its changed files, and what can be done with it.
//
// Every number reaches the host as a string. A numeric text node crosses the tree as a number and the
// host draws it blank.

export function Detail(props: { bridge: AcornBridge; projectId?: string }) {
  // The list loads, and reloads on a workspace switch. If this region mounted alone, it asks too; the
  // model dedupes a read for the same project.
  if (!model.data() && !model.loading() && props.projectId) void model.load(props.bridge, props.projectId)
  return (
    <Show when={model.data()} fallback={<EmptyState busy>Reading worktrees…</EmptyState>}>
      <Show when={model.current()} fallback={<Overview />} keyed>
        {(row) => <WorktreeView row={row} bridge={props.bridge} projectId={props.projectId} />}
      </Show>
    </Show>
  )
}

/** `+12` in the added colour and `−3` in the removed one, the way a diff stat reads. */
function Stat(props: { added: number | null; deleted: number | null }) {
  return (
    <Show when={props.added !== null || props.deleted !== null} fallback={<Text tone="muted">—</Text>}>
      <Inline>
        <Text tone="ok" emphasis="mono">{`+${props.added ?? 0}`}</Text>
        <Text tone="danger" emphasis="mono">{`−${props.deleted ?? 0}`}</Text>
      </Inline>
    </Show>
  )
}

function Overview() {
  const rows = () => model.all()
  const dirty = () => rows().filter((row) => row.worktree.files.length > 0).length
  const projects = () => model.data()?.projects.length ?? 0
  return (
    <Stack gap="section">
      <Heading level={1} eyebrow="Worktrees">All worktrees</Heading>
      <Text tone="muted">
        {`${plural(rows().length, 'worktree')} across ${plural(projects(), 'project')}, ${dirty()} with uncommitted changes.`}
      </Text>
      <Table size="sm" stickyHead minWidth={720}>
        <TableRow head>
          <TableHead>Worktree</TableHead>
          <TableHead priority="low">Project</TableHead>
          <TableHead>Changes</TableHead>
          <TableHead priority="low">Last commit</TableHead>
          <TableHead>Task</TableHead>
          <TableHead priority="low">Folder</TableHead>
        </TableRow>
        <For each={rows()}>
          {(row) => (
            <TableRow onPress={() => model.select(row.worktree.path)}>
              <TableCell>
                <Inline>
                  <Text emphasis="strong">{branchLabel(row.worktree)}</Text>
                  <Show when={row.worktree.main}><Text tone="muted">checkout</Text></Show>
                  <Show when={row.worktree.prunable}><Text tone="warn">missing</Text></Show>
                </Inline>
              </TableCell>
              <TableCell>{row.project.name}</TableCell>
              <TableCell>
                <Show when={row.worktree.files.length > 0} fallback={<Text tone="muted">clean</Text>}>
                  <Inline>
                    <Text>{plural(row.worktree.files.length, 'file')}</Text>
                    <Stat added={row.worktree.additions} deleted={row.worktree.deletions} />
                  </Inline>
                </Show>
              </TableCell>
              <TableCell>
                <Text tone="muted">{row.worktree.lastCommit ? ago(row.worktree.lastCommit.at) : '—'}</Text>
              </TableCell>
              <TableCell>
                <Text tone={row.worktree.task ? undefined : 'muted'}>{row.worktree.task?.title ?? 'none'}</Text>
              </TableCell>
              <TableCell>
                <Text emphasis="mono" tip={row.worktree.path}>{folderName(row.worktree.path)}</Text>
              </TableCell>
            </TableRow>
          )}
        </For>
      </Table>
    </Stack>
  )
}

/** Porcelain codes as words. The first letter is the index, the second the working tree. */
function statusWord(file: ChangedFile): string {
  const code = file.status
  if (code === '??') return 'new'
  if (code.includes('U') || code === 'AA' || code === 'DD') return 'conflict'
  if (code.includes('D')) return 'deleted'
  if (code.includes('R')) return 'renamed'
  if (code.includes('A')) return 'added'
  return 'modified'
}

function WorktreeView(props: { row: Listed; bridge: AcornBridge; projectId: string | undefined }) {
  const [removing, setRemoving] = createSignal(false)
  const worktree = (): Worktree => props.row.worktree

  const openTask = async () => {
    const task = worktree().task
    if (!task) return
    try {
      await props.bridge.ui.openTask(task.id)
    } catch (failure) {
      void props.bridge.ui.toast('Could not open the task', message(failure))
    }
  }

  return (
    <Stack gap="section">
      <Heading level={1} eyebrow={props.row.project.name}>{branchLabel(worktree())}</Heading>

      <Toolbar variant="actions">
        <Show when={worktree().task}>
          <Button variant="solid" tone="accent" onPress={() => void openTask()}>
            <Icon name="square-arrow-out-up-right" /> Open task
          </Button>
        </Show>
        <CopyButton text={worktree().path} title="Copy the folder path" always />
        <Show when={!worktree().main}>
          <Button variant="outline" tone="danger" onPress={() => setRemoving(true)}>
            <Icon name="trash-2" /> {worktree().task ? 'Remove worktree and task' : 'Remove worktree'}
          </Button>
        </Show>
      </Toolbar>

      <Show when={worktree().prunable}>
        <Alert tone="warn" title="The folder is gone">
          Git still has a record of this worktree. Removing it clears that record.
        </Alert>
      </Show>
      <Show when={worktree().locked}>
        <Alert tone="warn" title="Locked">Git refuses to remove a locked worktree until it is unlocked.</Alert>
      </Show>
      <Show when={worktree().error}>
        <Alert tone="danger" title="Git could not read this worktree">{worktree().error}</Alert>
      </Show>

      <Facts
        grouping="rows"
        items={[
          { label: 'Folder', value: worktree().path, mono: true, wide: true },
          { label: 'Task', value: worktree().task?.title ?? (worktree().main ? 'The project’s own checkout' : 'Not linked to an acorn task') },
          { label: 'HEAD', value: worktree().head?.slice(0, 7) ?? '—', mono: true },
          {
            label: 'Last commit',
            value: worktree().lastCommit ? `${worktree().lastCommit!.subject} · ${ago(worktree().lastCommit!.at)}` : '—',
          },
        ]}
      />

      <Section label="Uncommitted changes" count={worktree().files.length}>
        <Show
          when={worktree().files.length > 0}
          fallback={<EmptyState align="start" size="sm">{worktree().prunable ? 'Nothing to read.' : 'Nothing uncommitted.'}</EmptyState>}
        >
          <Inline>
            <Text tone="muted">{`${plural(worktree().files.length, 'file')}${worktree().filesTruncated ? ' or more' : ''}`}</Text>
            <Stat added={worktree().additions} deleted={worktree().deletions} />
          </Inline>
          <Table size="sm" stickyHead>
            <TableRow head>
              <TableHead>File</TableHead>
              <TableHead priority="low">Status</TableHead>
              <TableHead align="end">Lines</TableHead>
            </TableRow>
            <For each={worktree().files}>
              {(file) => (
                <TableRow>
                  <TableCell><Text emphasis="mono">{file.path}</Text></TableCell>
                  <TableCell><Text tone="muted">{statusWord(file)}</Text></TableCell>
                  <TableCell align="end"><Stat added={file.added} deleted={file.deleted} /></TableCell>
                </TableRow>
              )}
            </For>
          </Table>
          <Show when={worktree().filesTruncated}>
            <Text tone="muted" wrap>Only the first 500 files are listed. The totals count every file.</Text>
          </Show>
        </Show>
      </Section>

      <Show when={removing()}>
        <RemoveModal
          worktree={worktree()}
          bridge={props.bridge}
          onDismiss={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false)
            model.select(null)
            if (props.projectId) void model.load(props.bridge, props.projectId)
          }}
        />
      </Show>
    </Stack>
  )
}
