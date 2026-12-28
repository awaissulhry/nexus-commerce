'use client'

/** A name to write that is read whole without a pointer: as long as it needs, on two lines where one is too short. A name has no line of its own: Enter writes nothing. */
import { useLayoutEffect, useRef } from 'react'
import { Textarea } from '@/design-system/primitives'

export function NameArea({ value, onChange, label, bad }: { value: string; onChange: (name: string) => void; label: string; bad?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const e = ref.current; if (!e) return
    let wide = -1
    const fit = () => { if (e.clientWidth === wide) return; wide = e.clientWidth; e.style.height = '0px'; e.style.height = `${e.scrollHeight + e.offsetHeight - e.clientHeight}px` }
    fit(); const seen = new ResizeObserver(fit); seen.observe(e); return () => seen.disconnect()
  }, [value])
  return <Textarea ref={ref} className="mk-name-area" rows={1} honourRows value={value} aria-label={label} aria-invalid={bad || undefined} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, ' '))} />
}
