import type { InteractionTest } from '../interactionTests'
import type { EventEmitter } from 'events'
import type { ProfileRegistry } from '../../../src/main/settings/profiles'
import type { SettingsStore } from '../../../src/main/settings/settings'
import type { SessionStore } from '../../../src/main/session/session'
import type { PluginRegistry } from '../../../src/main/plugins/plugins'
import type { PluginStateStore } from '../../../src/main/plugins/pluginState'
import type { PluginFsDeps } from '../../../src/main/plugins/pluginFs'
import type { TmuxBackend } from '../../../src/main/terminal/tmux'
import type { prepareFixtures } from './fixtures'

export interface TestContext {
  backend: TmuxBackend
  hub: EventEmitter
  inputCount(): number
  registry: ProfileRegistry
  plugins: PluginRegistry
  settingsStore: SettingsStore
  sessionStore: SessionStore
  pluginState: PluginStateStore
  fsDeps: PluginFsDeps
  cliOpenDir?: string
  persistSession(): void
  parkPatch(id: string): Parameters<TmuxBackend['park']>[1]
  finishForegroundQuit(opts: { parkBusy: boolean; prompt: boolean }): Promise<void>
}

export interface SuiteContext extends TestContext, InteractionTest {
  root: string
  fixtures: ReturnType<typeof prepareFixtures>
}
