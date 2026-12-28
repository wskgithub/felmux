import type { InteractionTest } from '../interactionTests'
import type { EventEmitter } from 'events'
import type { ProfileRegistry } from '../../../src/main/profiles'
import type { SettingsStore } from '../../../src/main/settings'
import type { SessionStore } from '../../../src/main/session'
import type { PluginRegistry } from '../../../src/main/plugins'
import type { PluginStateStore } from '../../../src/main/pluginState'
import type { PluginFsDeps } from '../../../src/main/pluginFs'
import type { TmuxBackend } from '../../../src/main/tmux'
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
