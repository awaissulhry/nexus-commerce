'use client'

/**
 * Chooses Amazon's product type or eBay's category in the record of a product. New build of 25 December 2026 with the design system's
 * searching list: before, the panel was cut at the edge of the drawer, stood white in dark mode, and the arrow keys did nothing.
 *
 * Amazon gives one list (about 1,900 names), so it is read once and searched here. eBay has tens of thousands: eBay itself searches.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { get, query as address } from '@/app/channels/_lib/api'
import { AsyncListboxPanel, DetailPopover } from '@/design-system/components'
import { Input } from '@/design-system/primitives'
import { choicesOf, EBAY_MIN, found, listNote, type ProductTypeListItem } from './productTypes'
import styles from './productTypePicker.module.css'

/** What was read in this visit, so that a second field does not ask again. The server keeps its own copy for a day. */
const seen = new Map<string, ProductTypeListItem[]>()

export default function ProductTypePicker({ channel, marketplace, value, onChange, disabled, placeholder }: {
  channel: 'AMAZON' | 'EBAY'
  /** "IT", "DE"; null: no market chosen. */
  marketplace: string | null
  value: string
  onChange: (productType: string) => void
  disabled?: boolean
  placeholder?: string
}) {
  const ebay = channel === 'EBAY', [open, setOpen] = useState(false), [text, setText] = useState(''), [asked, setAsked] = useState('')
  const [items, setItems] = useState<ProductTypeListItem[]>([]), [reading, setReading] = useState(false), [error, setError] = useState<string | null>(null), turn = useRef(0)
  useEffect(() => { if (!ebay) return; const timer = window.setTimeout(() => setAsked(text.trim()), 300); return () => window.clearTimeout(timer) }, [text, ebay])

  const read = useCallback(async (fresh = false) => {
    const mine = ++turn.current, search = ebay ? asked : undefined
    setError(null)
    if (ebay && asked.length < EBAY_MIN) { setItems([]); setReading(false); return }
    const key = `${channel}:${marketplace ?? ''}:${(search ?? '').toLowerCase()}`, kept = fresh ? undefined : seen.get(key)
    if (kept) { setItems(kept); setReading(false); return }
    setReading(true)
    const answer = await get<{ items?: ProductTypeListItem[] }>(address('/listing-wizard/product-types', { channel, marketplace, search, refresh: fresh ? 1 : undefined }))
    if (answer.data) seen.set(key, answer.data.items ?? [])
    if (mine !== turn.current) return
    setReading(false)
    if (answer.error !== null) setError(answer.error)
    else setItems(answer.data.items ?? [])
  }, [channel, marketplace, ebay, asked])
  useEffect(() => { void read(); return () => { turn.current++ } }, [read])

  const shown = useMemo(() => (ebay ? items : found(items, text)), [items, text, ebay]), options = useMemo(() => choicesOf(shown), [shown])
  const chosen = items.find((one) => one.productType === value), what = ebay ? 'eBay category' : 'Amazon product type'
  const words = chosen ? chosen.displayName : value || (placeholder ?? `Choose the ${what}`)
  if (disabled) return <Input size="sm" disabled aria-label={what} title={words} value={value ? words : ''} />
  return (
    <DetailPopover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setText('') }} hoverDelay={0} label={`Choose the ${what}`} triggerLabel={value ? `${what}: ${words}` : `Choose the ${what}`} triggerClassName={styles.trigger} panelClassName={styles.panel}
      trigger={<span className={styles.now} title={words}><span className={value ? undefined : styles.empty}>{words}</span>{chosen && chosen.displayName !== chosen.productType && <small>{chosen.productType}</small>}<ChevronDown size={13} aria-hidden /></span>}>
      {({ close }) => (
        <AsyncListboxPanel label={ebay ? 'Search the categories of eBay' : 'Search the product types'} query={text} onQueryChange={setText} placeholder={ebay ? 'Type 2 letters or more' : 'Name or code'} options={options} value={value}
          loading={reading || (ebay && text.trim() !== asked && text.trim().length >= EBAY_MIN)} error={error ?? undefined} currentLabel={value ? words : undefined} message={listNote(shown.length, items.length, ebay)}
          emptyMessage={ebay && text.trim().length < EBAY_MIN ? 'Type 2 letters or more to search.' : 'Nothing found with these words.'} onRetry={() => void read(true)}
          onCommit={(next) => { onChange(next); close({ returnFocus: true }) }} onCancel={() => close({ returnFocus: true })} />
      )}
    </DetailPopover>
  )
}
