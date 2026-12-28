import { tr } from '../../../../shared/i18n'
import { ShortcutEditor } from '../ShortcutEditor'
import { type AppSettings, type Profile } from '../../app/api'

import { Group } from '../SettingsControls'

interface SectionProps {
  settings: AppSettings
  onChange(patch: Partial<AppSettings>): void
}

export function ShortcutsSection({
  settings,
  onChange,
  profiles,
  keyProfile,
  setKeyProfile
}: SectionProps & { profiles: Profile[]; keyProfile: string; setKeyProfile: (id: string) => void }) {
  const personal = !!keyProfile && Object.hasOwn(settings.profileShortcuts, keyProfile)

  return (
    <div className="settings-panel">
      <div className="settings-content">
        <Group title={tr('快捷键')}>
          <select
            className="settings-select"
            aria-label={tr('快捷键适用范围')}
            value={keyProfile}
            onChange={(e) => setKeyProfile(e.target.value)}
          >
            <option value="">{tr('全局快捷键')}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {keyProfile && (
            <label>
              <input
                type="checkbox"
                checked={personal}
                onChange={() => {
                  const keys = { ...settings.profileShortcuts }
                  if (personal) delete keys[keyProfile]
                  else keys[keyProfile] = { ...settings.shortcuts }
                  onChange({ profileShortcuts: keys })
                }}
              />
              {tr('使用独立快捷键（开启时复制全局配置，关闭后恢复跟随）')}
            </label>
          )}
          {(!keyProfile || personal) && (
            <ShortcutEditor
              key={keyProfile}
              keys={personal ? settings.profileShortcuts[keyProfile] : settings.shortcuts}
              update={(shortcuts) =>
                onChange(
                  personal
                    ? { profileShortcuts: { ...settings.profileShortcuts, [keyProfile]: shortcuts } }
                    : { shortcuts }
                )
              }
            />
          )}
        </Group>
      </div>
    </div>
  )
}
