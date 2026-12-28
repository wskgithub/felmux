import { useEffect, useState, type ReactNode } from 'react'
import type { TmStatusbarEntry } from '../../../shared/types'
import { clickStatusItem, onStatusChange } from './pluginHost'

interface Props {
  children: ReactNode
  onAction(): void
}

export function PluginStatusBar({ children, onAction }: Props) {
  const [items, setItems] = useState<TmStatusbarEntry[]>([])
  useEffect(() => onStatusChange(setItems), [])
  if (!children && !items.length) return null
  return (
    <footer className="statusbar">
      {children}
      {items.map((item) => (
        <span
          role={item.clickable ? 'button' : undefined}
          tabIndex={item.clickable ? 0 : undefined}
          onKeyDown={item.clickable ? e => {
            if (!e.nativeEvent.isComposing && !e.repeat && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              e.currentTarget.click()
            }
          } : undefined}
          key={item.key}
          className={item.clickable ? 'statusbar-item clickable' : 'statusbar-item'}
          style={item.color ? { color: item.color } : undefined}
          title={item.tooltip}
          data-key={item.key}
          onClick={
            item.clickable
              ? () => {
                  clickStatusItem(item.key)
                  onAction()
                }
              : undefined
          }
        >
          {item.text}
        </span>
      ))}
    </footer>
  )
}
