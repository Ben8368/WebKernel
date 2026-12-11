import type { ComponentProps } from 'react'
import { LineIcon } from './LineIcon'

export function StaticAppButton({ icon, label, iconOnly = false, muted = false }: {
  icon: ComponentProps<typeof LineIcon>['name']
  label: string
  iconOnly?: boolean
  muted?: boolean
}) {
  return (
    <button className="app-tool-button" type="button" disabled data-muted={muted || undefined}
      aria-label={iconOnly ? label : undefined}>
      <LineIcon name={icon} />
      {!iconOnly && label}
    </button>
  )
}

export function StaticAppSearch({ label }: { label: string }) {
  return (
    <label className="app-search">
      <LineIcon name="search" />
      <input type="search" placeholder={label} aria-label={label} disabled />
    </label>
  )
}
