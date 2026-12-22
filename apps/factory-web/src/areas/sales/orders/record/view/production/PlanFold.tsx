'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Disclosure } from '@nexus/ui/components'
import { useFlowWords } from '../../flow-words'

/**
 * "Plan and material", the last part of Production: closed until somebody wants it. An address that points at a part inside (#dates, #materials …)
 * opens it and brings that part into view, so every old link still lands.
 */
export function PlanFold({ children }: { readonly children: ReactNode }) {
  const f = useFlowWords()
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const land = () => {
      const id = decodeURIComponent(window.location.hash.slice(1))
      const inside = id ? document.getElementById(id) : null
      if (!inside || !box.current?.contains(inside)) return
      setOpen(true)
      requestAnimationFrame(() => inside.scrollIntoView({ block: 'start' }))
    }
    land()
    window.addEventListener('hashchange', land)
    return () => window.removeEventListener('hashchange', land)
  }, [])
  return (
    <div ref={box} className="fw-pt-plan">
      <Disclosure open={open} onToggle={(event) => setOpen(event.currentTarget.open)} summary={<><b>{f('tb.plan')}</b> <span className="fw-pt-hint">{f('tb.planHint')}</span></>}>
        <div className="fw-pt">{children}</div>
      </Disclosure>
    </div>
  )
}
