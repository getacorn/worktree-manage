import { createSignal, Show } from 'solid-js'
import type { AcornBridge } from 'acorn-plugin-sdk'
import { Alert, Button, Checkbox, Modal, ModalActions, ModalBody, Text } from 'acorn-plugin-sdk/remote'
import { REMOVE_PATH, type Worktree } from '../wire.ts'
import { branchLabel, message } from './model.ts'

// The one confirmation for both kinds of removal.
//
// A worktree with a task goes through core's archive, the same call the task's own close button makes,
// so the teardown script, the session stops and every plugin's cleanup still run, and the task can be
// restored from the Archive later. Anything else is a plain `git worktree remove` on this plugin's node.
// Either way the branch stays.

type ArchiveResult = { ok: true } | { ok: false; reason: string }

export function RemoveModal(props: {
  worktree: Worktree
  bridge: AcornBridge
  onDismiss: () => void
  onRemoved: () => void
}) {
  const [force, setForce] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const task = () => props.worktree.task
  const dirty = () => props.worktree.files.length > 0
  // Git refuses a dirty worktree without `--force`, so the person says so first rather than after.
  const ready = () => !busy() && (!dirty() || force())

  const confirm = async () => {
    if (!ready()) return
    setBusy(true)
    setError(null)
    try {
      const current = task()
      if (current) {
        const result = await props.bridge.api.post<ArchiveResult>(
          `/v1/core/tasks/${encodeURIComponent(current.id)}/archive`,
          { deleteWorktree: true, force: force() },
        )
        if (!result.ok) throw new Error(result.reason)
      } else {
        await props.bridge.api.post(REMOVE_PATH, { path: props.worktree.path, force: force() })
      }
      void props.bridge.ui.toast(current ? `Archived “${current.title}” and removed its worktree` : 'Worktree removed')
      props.onRemoved()
    } catch (failure) {
      setError(message(failure))
      setBusy(false)
    }
  }

  return (
    <Modal title={task() ? 'Remove the worktree and its task?' : 'Remove this worktree?'} size="sm" role="alertdialog" onDismiss={props.onDismiss}>
      <ModalBody>
        <Show
          when={task()}
          fallback={<Text wrap>{`This deletes the folder ${props.worktree.path}.`}</Text>}
        >
          {(linked) => (
            <Text wrap>
              {`This archives the task “${linked().title}” and deletes its folder ${props.worktree.path}. `
                + 'Stopping its terminals and agents is part of archiving. You can restore the task from the Archive.'}
            </Text>
          )}
        </Show>
        <Text tone="muted" wrap>{`The branch ${branchLabel(props.worktree)} is kept.`}</Text>

        <Show when={dirty()}>
          <Alert tone="warn" title="Uncommitted changes">
            {`${props.worktree.files.length === 1 && !props.worktree.filesTruncated ? '1 file has' : `${props.worktree.files.length}${props.worktree.filesTruncated ? '+' : ''} files have`} changes that are not committed. They will be lost.`}
          </Alert>
        </Show>
        <Show when={dirty() || task()}>
          <Checkbox
            checked={force()}
            onChange={(checked: boolean) => setForce(checked)}
            label={task() ? 'Discard uncommitted changes and stop running sessions' : 'Discard uncommitted changes'}
          />
        </Show>

        <Show when={error()}>
          <Text tone="danger" wrap>{error()}</Text>
        </Show>
      </ModalBody>
      <ModalActions>
        <Button variant="ghost" onPress={props.onDismiss}>Cancel</Button>
        <Button variant="solid" tone="danger" busy={busy()} disabled={!ready()} onPress={() => void confirm()}>
          {task() ? 'Archive task and remove' : 'Remove worktree'}
        </Button>
      </ModalActions>
    </Modal>
  )
}
