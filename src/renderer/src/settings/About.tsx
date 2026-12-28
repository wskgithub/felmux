import { tr, language } from '../../../shared/i18n'
import { useState } from 'react'
import { api } from '../app/api'
import mark from '../../../../build/mark.svg'

const project = 'https://github.com/wskgithub/term-manager'
const buildTime = () => new Date(__BUILD_INFO__.utc).toLocaleString(language())
export const buildLabel = () => [__APP_VERSION__, __BUILD_INFO__.revision, buildTime()].join(' · ')
const links = [
  [
    '项目主页',
    'GitHub',
    '',
    'M6 17a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0-1V8m0-6a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm12 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM18 8v1a5 5 0 0 1-5 5h-2a5 5 0 0 0-4 3'
  ],
  ['报告问题', 'Issues', '/issues', 'M21 11a9 9 0 0 1-9 9H3l1.5-4A9 9 0 1 1 21 11ZM12 7v4m0 4h.01'],
  ['开源许可', 'MIT', '/blob/master/LICENSE', 'M6 2h9l5 5v15H4V2zM14 2v6h6M8 12h8M8 16h6']
] as const

const greetings = [
  '喵，今晚我值班。',
  '你的光标，借我玩一下？',
  '还没睡呀？去喝口水吧。',
  '我喜欢晒太阳，也喜欢晒月亮。'
] as const

// 彩蛋只在「关于」页存活。所有操作使用普通按钮，不监听全局按键，也不连接终端。
function NightShift() {
  const [stars, setStars] = useState(0)
  const [pets, setPets] = useState(0)
  const awake = stars === 5
  const hint = awake
    ? tr('让夜班猫回去睡觉')
    : stars
      ? tr('再点 {0} 次，叫醒夜班猫', (5 - stars))
      : tr('Felmux · 点亮星星')

  return (
    <div className="night-banner">
      <div className="night-sky" aria-hidden="true" />
      <div className="brand-lockup">
        <button
          type="button"
          className="brand-mark"
          title={hint}
          aria-label={hint}
          aria-pressed={awake}
          onClick={() => {
            setStars((n) => (n + 1) % 6)
            setPets(0)
          }}
        >
          <img alt="" src={mark} draggable={false} />
        </button>
        <div>
          <h1>Felmux</h1>
          <div className="brand-subtitle">{tr('Linux 终端工作区')}</div>
          <div className="brand-motto">{tr('你收工，夜班猫接班。')}</div>
        </div>
      </div>
      <div className="night-message" role="status">
        {awake && <span key={pets}>{tr(greetings[pets % greetings.length])}</span>}
        {stars > 0 && !awake && (
          <span className="night-stars" aria-label={hint}>
            {Array.from({ length: 5 }, (_, i) => (
              <i key={i} className={i < stars ? 'lit' : ''}>
                ✦
              </i>
            ))}
          </span>
        )}
      </div>
      {awake && (
        <div className="night-rooftop">
          <button
            type="button"
            className="night-cat"
            title={tr('摸摸夜班猫')}
            aria-label={tr('摸摸夜班猫')}
            onClick={() => setPets((n) => n + 1)}
          >
            <svg viewBox="0 0 48 38" shapeRendering="crispEdges" aria-hidden="true">
              <g className="night-tail">
                <path fill="#10162e" d="M25 35h9v-2h3v-4h2V19h2v-2h4v2h2v12h-2v3h-3v2h-4v2H25z" />
                <path fill="#df9874" d="M39 22v-3h2v-2h4v2h2v5h-3v-3h-3v3h-2z" />
              </g>
              <path
                fill="#0c1226"
                d="M7 2h3v2h3v2h3v2h7V6h3V4h3V2h3v11h2v9h-2v3h-2v4h2v6h2v3H5v-3h2v-6h2v-4H7v-3H5v-9h2z"
              />
              <path
                fill="#9ba0ef"
                d="M7 2h3v2H8v9H6v8H5v-8h2zM10 4h3v2h-3zM13 6h3v2h-3zM16 8h7v1h-7zM29 2h3v2h-3z"
              />
              <path fill="#d08e84" d="M10 7h2v2h2v2h-4zM27 7h2v4h-4V9h2zM18 19h3v2h-3z" />
              <path className="night-eyes" fill="#ffda8b" d="M11 14h5v5h-5zM23 14h5v5h-5z" />
              <path fill="#11172e" d="M13 14h2v4h-2zM24 14h2v4h-2z" />
              <path
                fill="#9ba0ef"
                d="M1 19h6v1H1zM2 23h5v1H2zM32 19h6v1h-6zM32 23h5v1h-5zM10 36h5v2h-5zM23 36h5v2h-5z"
              />
              <path fill="#72efd1" d="M9 25h21v3H9zM11 28h5v5h-2v2h-3z" />
              <path fill="#ffc16c" d="M18 27h3v3h-3z" />
            </svg>
            {pets > 0 && (
              <span key={pets} aria-hidden="true" className="night-heart">
                ♥
              </span>
            )}
          </button>
        </div>
      )}
    </div>
  )
}

export function About({ children }: { children: React.ReactNode }) {
  return (
    <div className="settings-panel">
      <section className="about" aria-label={tr('关于 Felmux')}>
        <NightShift />
        <div className="about-info">
          <h2>{tr('当前版本 ')}<span>v{__APP_VERSION__}</span>
          </h2>
          <p>{tr('在同一窗口管理 Shell 和 SSH。把任务留在后台，回来时接着做。')}</p>
        </div>
        <div className="about-links">
          {links.map(([name, label, suffix, path]) => (
            <button type="button" key={name} onClick={() => api.openExternal(project + suffix)}>
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={path} />
              </svg>
              {tr(name)}
              <span>{label}</span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M3 13 13 3M5 3h8v8" />
              </svg>
            </button>
          ))}
        </div>
        {children}
        <footer>
          © 2026 wskgithub{' '}
          <span>{tr('构建 ')}{__BUILD_INFO__.revision} · {buildTime()}
          </span>
        </footer>
      </section>
    </div>
  )
}
