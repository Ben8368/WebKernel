import { clampPercent } from './utils'

export function GaugeSvg({ value, label, title, display }: {
  value?: number
  label: string
  title?: string
  display?: string
}) {
  const circumference = 2 * Math.PI * 27
  const percent = clampPercent(value)
  const text = display ?? (value === undefined ? '—' : `${Math.round(percent)}%`)
  return (
    <div className="rp-gauge" role="img" aria-label={`${label} ${text}${title ? `，${title}` : ''}`} title={title}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="27" className="rp-gauge-track" />
        {percent > 0 && <circle cx="32" cy="32" r="27" className="rp-gauge-value" transform="rotate(-90 32 32)"
          strokeDasharray={circumference} strokeDashoffset={circumference * (1 - percent / 100)} />}
        <text x="32" y="29" textAnchor="middle">{label}</text>
        <text x="32" y="44" textAnchor="middle">{text}</text>
      </svg>
    </div>
  )
}
