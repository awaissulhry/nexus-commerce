'use client'

import { useMemo, useState } from 'react'
import { PackageSearch, Search } from 'lucide-react'
import { Button, Checkbox, Input, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../i18n/format'
import { Modal } from '../../i18n/ds-parts'
import type { Locale } from '../../i18n/locales'
import type { Translate } from '../../i18n/messages'
import { say, type Door } from '../model'
import { orderGroupsOf, type DeliveredItem, type DraftRow } from './model'
import type { DeliveredRead } from './use-return-draft'

/**
 * s4 (N29) — "Add from orders…": what was delivered, by order, ticked in one go from as many orders as needed; each ticked item becomes one
 * row with all the pieces that may still come back. An item asked already, or in a row already, stays in the list and says so.
 */
export interface AddFromOrdersWindowProps {
  readonly door: Door
  readonly t: Translate
  readonly locale: Locale
  readonly delivered: DeliveredRead
  readonly rows: readonly DraftRow[]
  /** Opened from an order's line: that order's items stand alone until the search is cleared. */
  readonly find?: string
  readonly onAgain: () => void
  readonly onAdd: (items: readonly DeliveredItem[]) => void
  readonly onClose: () => void
}

export function AddFromOrdersWindow({ door, t, locale, delivered, rows, find = '', onAgain, onAdd, onClose }: AddFromOrdersWindowProps) {
  const [q, setQ] = useState(find)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const items = useMemo(() => (delivered.state === 'ready' ? delivered.items : []), [delivered])
  const groups = useMemo(() => orderGroupsOf(items, rows, q), [items, rows, q])
  const picked = useMemo(() => items.filter((item) => ticked.has(item.key)), [items, ticked])
  const tick = (keys: readonly string[], on: boolean) =>
    setTicked((before) => {
      const next = new Set(before)
      for (const key of keys) {
        if (on) next.add(key)
        else next.delete(key)
      }
      return next
    })

  return (
    <Modal
      open
      size="lg"
      icon={PackageSearch}
      tone="blue"
      onClose={onClose}
      title={t('new.pick.title')}
      footer={
        <>
          <Button onClick={onClose}>{t('new.pick.cancel')}</Button>
          <Button variant="primary" disabled={picked.length === 0} title={picked.length === 0 ? t('new.pick.addNone') : undefined} onClick={() => onAdd(picked)}>
            {picked.length === 0 ? t('new.pick.title') : t('new.pick.add', { count: picked.length })}
          </Button>
        </>
      }
    >
      <div className="fw-rgr-from">
        <Input autoFocus type="search" leadingIcon={<Search size={14} aria-hidden />} value={q} placeholder={t('new.pick.find')} aria-label={t('new.pick.find')} onChange={(event) => setQ(event.target.value)} />
        {delivered.state === 'reading' && (
          <p className="fw-rgr-from-say" role="status">
            <Spinner size={14} /> {t('new.pick.reading')}
          </p>
        )}
        {delivered.state === 'failed' && (
          <p className="fw-rgr-from-say" role="alert">
            {t('new.pick.failed')}{' '}
            <Button size="sm" onClick={onAgain}>
              {t('new.pick.again')}
            </Button>
          </p>
        )}
        {delivered.state === 'ready' && groups.length === 0 && <p className="fw-rgr-from-say">{items.length === 0 ? t(`new.pick.none.${door}`) : t('new.pick.noMatch', { words: q.trim() })}</p>}
        {groups.map((group) => {
          const order = group.label ? say(group.label, locale) : t('new.pick.noOrder')
          const free = group.items.flatMap((entry) => (entry.free ? [entry.item.key] : []))
          const all = free.length > 0 && free.every((key) => ticked.has(key))
          return (
            <fieldset key={group.key} className="fw-rgr-from-order">
              <legend>
                <Checkbox checked={all} disabled={free.length === 0} aria-label={t('new.pick.group', { order })} label={order} onChange={(event) => tick(free, event.target.checked)} />
              </legend>
              {group.items.map(({ item, takenBy, free: can }) => (
                <div key={item.key} className={can ? 'fw-rgr-from-item' : 'fw-rgr-from-item is-held'}>
                  <Checkbox checked={ticked.has(item.key)} disabled={!can} label={item.size ? `${item.description} · ${item.size}` : item.description} onChange={(event) => tick([item.key], event.target.checked)} />
                  <span className="fw-rgr-from-facts">
                    {takenBy !== null ? t('new.pick.inRow', { row: takenBy }) : item.canReturn < 1 ? t('new.pick.asked') : t('new.pick.left', { count: item.canReturn })}
                    {item.deliveredOn && <span className="fw-prs-muted"> · {t('new.pick.delivered', { date: formatDate(item.deliveredOn, { locale }) })}</span>}
                    {can && item.warning && <span className="fw-rgr-from-warn">{t(`new.pick.late.${door}`)}</span>}
                  </span>
                </div>
              ))}
            </fieldset>
          )
        })}
      </div>
    </Modal>
  )
}
