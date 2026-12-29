import type { CSSProperties } from 'react'
import './sum-figure.css'

/**
 * The figure of a tile of the design system's MetricStrip: a long one ("€ 128,450.75") is drawn smaller in a narrow tile, so all of it stands inside, as
 * lib/kpi-tile does for its own tiles. Two figures in one (" · " between them) may stand on two lines; the size is that of the longer one.
 */
export function SumFigure({ children }: { readonly children: string }) {
  const chars = Math.max(...children.split(' · ').map((part) => part.length))
  return (
    <span className="fw-sum-figure" style={{ '--fw-sum-chars': chars } as CSSProperties}>
      {children}
    </span>
  )
}
