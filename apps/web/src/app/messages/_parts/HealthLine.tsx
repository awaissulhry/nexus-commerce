'use client'

/**
 * Does every channel still talk to us? One line in the band — "Amazon: last mail 09:05 · eBay: 1 of 2 live" — that opens
 * Messages › Settings, where the steps stand. A stopped channel is red and says why; colour is never the only sign.
 */
import { Lock } from 'lucide-react'
import type { HealthView } from '@nexus/shared/messages'
import Link from '@/lib/workspaces/Link'
import { bandWords } from '../_lib/listModel'
import s from './healthLine.module.css'

export function HealthLine({ items, href, single }: { items: readonly HealthView[]; href: string; /** Phone: one line, the worst channel only. */ single?: boolean }) {
  const crowded = items.reduce((sum, item) => sum + item.name.length + item.words.length + 4, 0) > 112
  return (
    <Link href={href} data-crowded={crowded ? '' : undefined} className={single ? `${s.line} ${s.single}` : s.line} aria-label={`Do the channels work? ${items.map((item) => `${item.name}: ${bandWords(item.words)}`).join('. ')}. Open Settings`}>
      {items.map((item) => (
        <span key={item.id} className={s.item} data-tone={item.tone}>
          {item.tone === 'locked' ? <Lock size={11} strokeWidth={2.25} aria-hidden /> : <i aria-hidden />}
          <b>{item.name}:</b> {bandWords(item.words)}
        </span>
      ))}
    </Link>
  )
}
