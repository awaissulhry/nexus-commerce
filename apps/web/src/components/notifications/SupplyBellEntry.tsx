'use client'

/**
 * ISR v2 FW-4 — one supply entry of the bell (board X14 / X18): old → new level · SKU · time / title / facts (own and
 * Amazon) / → next step · the page that acts. The whole entry is ONE link to that page (its supplyHref); "⋯" beside it
 * holds Snooze 1 day, Mute this SKU (or the snooze in force, to lift it) and Mark read. Nothing is decided here.
 */
import { ArrowRight, MoreHorizontal } from 'lucide-react'
import { Menu, type MenuItemDef } from '@/design-system/components'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { SUPPLY_PAGE_WORDS, entryTime, snoozeWords, type SnoozeChoice, type SnoozeView, type SupplyEntry } from './supplyBellModel'
import styles from './SupplyBell.module.css'

export interface SupplyBellEntryProps {
  entry: SupplyEntry
  now: Date
  snooze: SnoozeView | null
  /** Phone: 44 px targets. */
  touch: boolean
  onOpen: (entry: SupplyEntry) => void
  onMarkRead: (entry: SupplyEntry) => void
  onSnooze: (entry: SupplyEntry, choice: SnoozeChoice) => void
  onUnsnooze: (entry: SupplyEntry) => void
}

export function SupplyBellEntry({ entry, now, snooze, touch, onOpen, onMarkRead, onSnooze, onUnsnooze }: SupplyBellEntryProps) {
  const sku = entry.sku || 'this SKU'
  const canSnooze = !!entry.productId
  const noProduct = 'This entry names no product, so it cannot be snoozed.'
  const items: MenuItemDef[] = snooze
    ? [{ id: 'unsnooze', label: snooze.mode === 'MUTE' ? 'Unmute this SKU' : 'Stop snoozing', description: snoozeWords(snooze, now), onSelect: () => onUnsnooze(entry) }]
    : [
      { id: 'snooze', label: 'Snooze 1 day', disabled: !canSnooze, description: canSnooze ? undefined : noProduct, onSelect: () => onSnooze(entry, '1d') },
      { id: 'mute', label: 'Mute this SKU', disabled: !canSnooze, description: canSnooze ? undefined : noProduct, onSelect: () => onSnooze(entry, 'mute') },
    ]
  items.push(entry.unread
    ? { id: 'read', label: 'Mark read', onSelect: () => onMarkRead(entry) }
    : { id: 'read', label: 'Mark read', disabled: true, description: 'Already read.' })

  const content = (
    <>
      <span className={styles.line}>
        <span className={styles.dot} data-unread={entry.unread || undefined} aria-hidden />
        {entry.from && <><SupplyLevelPill level={entry.from} /><ArrowRight size={12} aria-hidden className={styles.arrow} /></>}
        <SupplyLevelPill level={entry.to} />
        <span className={styles.sku}>{entry.sku}</span>
        <time className={styles.time} dateTime={entry.at}>{entryTime(entry.at, now)}</time>
      </span>
      <span className={styles.title}>
        <span className={styles.srOnly}>{entry.unread ? 'Unread. ' : ''}</span>
        {entry.title}
      </span>
      {entry.facts && <span className={styles.facts}>{entry.facts}</span>}
      {(entry.next || entry.page) && (
        <span className={styles.next}>
          <ArrowRight size={12} aria-hidden />
          <span>{entry.next && <b>{entry.next} </b>}{entry.page && <span className={styles.page}>{entry.next ? '· ' : ''}{SUPPLY_PAGE_WORDS[entry.page]}</span>}</span>
        </span>
      )}
      {snooze && <span className={styles.snoozed}>{snoozeWords(snooze, now)}</span>}
    </>
  )

  return (
    <li className={styles.entry} data-unread={entry.unread || undefined} data-touch={touch || undefined}>
      {entry.href ? (
        <Link href={entry.href} className={styles.link} onClick={() => onOpen(entry)}>{content}</Link>
      ) : (
        <div className={styles.link} data-static>{content}</div>
      )}
      <Menu
        label={<MoreHorizontal size={16} aria-hidden />}
        items={items}
        align="right"
        touch={touch}
        className={styles.more}
        triggerProps={{ className: 'nds-btn ghost sm', 'aria-label': `More for ${sku}` }}
      />
    </li>
  )
}
