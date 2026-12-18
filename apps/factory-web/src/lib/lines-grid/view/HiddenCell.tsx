import { Lock } from 'lucide-react'
import './hidden-cell.css'

/**
 * N22 (owner round 2026-12-17, session 6): a line's value the brand does not share with this reader (its own delivery address, for a
 * designer): a lock and the words — "Hidden by your Admin" (portal), "Hidden by the customer" (office). Never edited there.
 */
export function HiddenCell({ words }: { readonly words: string }) {
  return (
    <span className="fw-lg-cell fw-lg-hidden">
      <Lock size={14} aria-hidden />
      <span className="fw-lg-celltext">{words}</span>
    </span>
  )
}
