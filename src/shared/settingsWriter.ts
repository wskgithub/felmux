import type { AppSettings } from './types'

type Patch = Partial<AppSettings>
export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

// Serialize IPC writes. Preview edits without applying destructive changes:
// optimistic history / snapshot changes could delete data before a failed save.
export function settingsWriter(
  initial: AppSettings,
  write: (patch: Patch) => Promise<AppSettings>,
  render: (confirmed: AppSettings, state: SaveState, draft: AppSettings) => void
) {
  let confirmed = initial
  let failed: Patch = {}
  const pending: Patch[] = []
  let tail = Promise.resolve()
  let lastSave: SaveState = 'idle'

  function publish() {
    // The form reflects every click immediately. Only persisted changes reach
    // the shell, plugin permissions, scrollback and history retention.
    // SSH has a separate draft editor. Never offer a connection before it can be used.
    const draft: AppSettings = pending.length
      ? Object.assign({}, confirmed, ...pending, { connections: confirmed.connections })
      : confirmed
    const status = pending.length ? 'saving' : Object.keys(failed).length ? 'error' : lastSave
    render(confirmed, status, draft)
  }

  function save(patch: Patch, retryable = true): Promise<void> {
    pending.push(patch)
    publish()
    const next = tail.then(async () => {
      try {
        confirmed = await write(patch)
        lastSave = 'saved'
        for (const key of Object.keys(patch)) delete failed[key as keyof AppSettings]
      } catch (error) {
        lastSave = 'idle'
        // The SSH editor owns unsaved drafts and offers its own explicit save.
        if (retryable && !('connections' in patch)) failed = { ...failed, ...patch }
        throw error
      } finally {
        pending.shift()
        publish()
      }
    })
    tail = next.catch(() => {})
    return next
  }

  function failedPatch(): Patch | undefined {
    if (!pending.length && Object.keys(failed).length) return { ...failed }
  }

  function dismiss() {
    failed = {}
    lastSave = 'idle'
    publish()
  }

  return { save, failedPatch, dismiss }
}
