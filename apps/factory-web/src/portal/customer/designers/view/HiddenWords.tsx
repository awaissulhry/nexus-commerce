import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import '../designers.css'

/** What stands in the place of a value this person does not see: a lock and the words ("Hidden by your Admin"). */
export function HiddenWords({ children }: { readonly children: ReactNode }) {
  return (
    <span className="fw-dsee-hidden">
      <Lock size={14} aria-hidden />
      <span>{children}</span>
    </span>
  )
}
