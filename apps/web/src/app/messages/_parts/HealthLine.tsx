'use client'

/**
 * Does every channel still talk to us? One line in the band — "Amazon: last mail 09:05 · eBay: 1 of 2 live" — that opens
 * Messages › Settings, where the steps stand. A stopped channel is red and says why; colour is never the only sign.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { Lock } from 'lucide-react'
import type { HealthView } from '@nexus/shared/messages'
import Link from '@/lib/workspaces/Link'
import { bandWords } from '../_lib/listModel'
import s from './healthLine.module.css'

/** How many channels do not stand in the one row: they are hidden, and "+2" says so. */
function useHidden(count: number) {
  const row = useRef<HTMLSpanElement>(null)
  const [hidden, setHidden] = useState(0)
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const look = () => {
      const all = [...el.children] as HTMLElement[]
      const top = Math.min(...all.map((one) => one.offsetTop))
      setHidden(all.filter((one) => one.toggleAttribute('data-out', one.offsetTop > top)).length)
    }
    const observer = new ResizeObserver(look)
    observer.observe(el)
    look()
    return () => observer.disconnect()
  }, [count])
  return { row, hidden }
}

export function HealthLine({ items, href, single }: { items: readonly HealthView[]; href: string; /** Phone: one line, the worst channel only. */ single?: boolean }) {
  const { row, hidden } = useHidden(items.length)
  const crowded = items.reduce((sum, item) => sum + item.name.length + item.words.length + 4, 0) > 112
  return (
    <Link href={href} data-crowded={crowded ? '' : undefined} className={single ? `${s.line} ${s.single}` : s.line} title={hidden ? items.map((item) => `${item.name}: ${bandWords(item.words)}`).join(' · ') : undefined} aria-label={`Do the channels work? ${items.map((item) => `${item.name}: ${bandWords(item.words)}`).join('. ')}. Open Settings`}>
      <span ref={row} className={s.row}>{items.map((item) => (
        <span key={item.id} className={s.item} data-tone={item.tone}>
          {item.tone === 'locked' ? <Lock size={11} strokeWidth={2.25} aria-hidden /> : <i aria-hidden />}
          <span className={s.says}><b>{item.name}:</b> {bandWords(item.words)}</span>
        </span>
      ))}</span>
      {hidden > 0 && <b className={s.more}>+{hidden}</b>}
    </Link>
  )
}
