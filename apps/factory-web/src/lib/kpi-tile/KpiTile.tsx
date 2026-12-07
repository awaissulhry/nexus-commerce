import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import type { DepartmentTone } from '../department/model'
import '../department/department.css'
import '../dept-solid/dept-solid.css'
import './kpi-tile.css'

/**
 * owr-b-13 13.3 (look S4 K3) — the design's ONE counter tile (prototype css/v2.css:104-112 `.kpis` / `.kpi`, :602 its size, :1346 its top
 * alignment, :1389 six tiles on a middle width, :398 / :404 two a row on a phone; css/q-portal.css:54-55 the portal; markup js/sheet.js:233,
 * js/rec.js:174 `kpiTile`): the icon tile in the tone, the big number, the label UNDER it, a 4 px left border in the tone's solid step. A
 * tile that filters is a button (`aria-pressed`, the tone's ground when pressed), one that goes somewhere a link, one that only counts a
 * plain box. Tones: the thirteen DS grid tones (lib/department + lib/dept-solid, light and dark). The words are the page's: a label is
 * singular at 1 ("1 Line not equal"). Static: no DS Modal, no state.
 */
export type KpiTone = DepartmentTone

interface KpiTileBase {
  readonly tone: KpiTone
  /** A lucide icon (the design: 18 px on a 40 px tile), drawn as decoration. */
  readonly icon: ReactNode
  /** The number (or amount), as the page formats it. */
  readonly value: ReactNode
  /** The words under it — singular at 1. */
  readonly label: ReactNode
  readonly className?: string
}

export type KpiTileProps =
  | (KpiTileBase & { readonly onClick: () => void; readonly pressed?: boolean; readonly href?: never })
  | (KpiTileBase & { readonly href: string; readonly onClick?: never; readonly pressed?: never })
  | (KpiTileBase & { readonly onClick?: never; readonly href?: never; readonly pressed?: never })

/**
 * gh-b-21 (glitch hunt, S2's look V03-P01/P15, V13-P26): the number's length in characters, for kpi-tile.css — the number stays on ONE
 * line ("€" never alone above "32,511") and a long one (an amount) is drawn smaller in a narrow tile so all of it stays inside.
 */
function kpiNumberStyle(value: ReactNode): CSSProperties | undefined {
  return typeof value === 'string' || typeof value === 'number' ? ({ '--fw-kpi-chars': String(value).length } as CSSProperties) : undefined
}

export function KpiTile(props: KpiTileProps): ReactNode {
  const { tone, icon, value, label, className } = props
  const cls = ['fw-kpi', `fw-dept-tone-${tone}`, className ?? ''].filter(Boolean).join(' ')
  const inner = (
    <>
      <span className="fw-kpi-ic" aria-hidden="true">
        {icon}
      </span>
      <span className="fw-kpi-body">
        <span className="fw-kpi-n" style={kpiNumberStyle(value)}>
          {value}
        </span>
        <span className="fw-kpi-l">{label}</span>
      </span>
    </>
  )
  if (props.onClick) {
    return (
      <button type="button" className={cls} aria-pressed={props.pressed} onClick={props.onClick}>
        {inner}
      </button>
    )
  }
  if (props.href != null) {
    return (
      <Link href={props.href} className={cls}>
        {inner}
      </Link>
    )
  }
  return <div className={cls}>{inner}</div>
}

/** The row of tiles (design `.kpis`): as many as fit at 150 px each; two a row on a phone; six tiles three a row on a middle width. */
export function KpiTiles({ children, label, className }: { readonly children: ReactNode; readonly label?: string; readonly className?: string }): ReactNode {
  return (
    <div className={['fw-kpis', className ?? ''].filter(Boolean).join(' ')} role={label ? 'group' : undefined} aria-label={label}>
      {children}
    </div>
  )
}
