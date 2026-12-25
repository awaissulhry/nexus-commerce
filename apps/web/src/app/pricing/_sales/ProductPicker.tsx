'use client'

/** "Add products": search, tick, done. The list is the one of Prices, the best sellers first. A pasted list of SKUs ticks itself. */
import { useMemo, useState, type ClipboardEvent, type RefObject } from 'react'
import { Check, Search } from 'lucide-react'
import { Banner, EmptyState, Listbox, Modal, PressableRow, Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import type { PriceRow, PricesAnswer } from '../_lib/answers'
import { rowsOf } from '../_lib/model'
import { many, shortTitle } from '../_lib/words'
import s from './sale.module.css'

export interface PickedProduct { id: string; name: string; colour: string | null; size: string | null; photo: string | null; sizes: number }
export const pickedOf = (row: PriceRow): PickedProduct => ({ id: row.key, name: shortTitle(row.name), colour: row.colour, size: null, photo: row.photo, sizes: row.sizes.length })
const FIRST = 60
/** Products that are added to the ones that are there: a whole product takes the place of its sizes. */
export function joinProducts(was: readonly PickedProduct[], more: readonly PickedProduct[], rows: readonly PriceRow[]): PickedProduct[] {
  const all = [...new Map([...was, ...more].map((p) => [p.id, p])).values()]
  const inWhole = new Set(rows.filter((r) => all.some((p) => p.id === r.key)).flatMap((r) => r.sizes.map((z) => z.productId)))
  return all.filter((p) => !p.size || !inWhole.has(p.id))
}
/** A pasted list: a SKU of a size takes the size, a SKU of a product takes all its sizes. */
export function findSkus(data: Pick<PricesAnswer, 'rows'>, text: string): { found: PickedProduct[]; missing: string[] } {
  const wanted = [...new Set(text.split(/[\s,;]+/).map((w) => w.trim()).filter(Boolean))]
  const bySku = new Map<string, PickedProduct>()
  for (const r of data.rows) {
    bySku.set(r.sku.toLowerCase(), pickedOf(r))
    for (const z of r.sizes) if (z.sku.toLowerCase() !== r.sku.toLowerCase()) bySku.set(z.sku.toLowerCase(), { ...pickedOf(r), id: z.productId, size: z.size ?? z.sku, sizes: 1 })
  }
  const found = wanted.flatMap((w) => bySku.get(w.toLowerCase()) ?? [])
  return { found: [...new Map(found.map((p) => [p.id, p])).values()], missing: wanted.filter((w) => !bySku.has(w.toLowerCase())) }
}

export function ProductPicker({ data, error, taken, touch, only, title = 'Add products', opener, onAdd, onClose }: {
  data: PricesAnswer | null; error: string | null; taken: ReadonlySet<string>; touch: boolean
  /** Only products that are sold on this channel. */
  only?: string; title?: string
  /** The button that opens this list. The list also opens by itself: after it, the keyboard stands on this button all the same. */
  opener?: RefObject<HTMLButtonElement | null>; onAdd: (products: PickedProduct[]) => void; onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [brand, setBrand] = useState('')
  const brands = useMemo(() => [...new Set((data?.rows ?? []).flatMap((r) => r.brand ?? []))].sort(), [data])
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const rows = useMemo(() => (data ? rowsOf(data, { search, channels: only ? [only] : [], types: type ? [type] : [], why: [], need: null }).map((r) => r.row).filter((r) => !taken.has(r.key) && (!brand || r.brand === brand)) : []), [data, search, type, brand, taken, only])
  const press = (key: string) => setPicked((was) => { const next = new Set(was); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const [list, setList] = useState<ReturnType<typeof findSkus> | null>(null)
  const paste = (e: ClipboardEvent) => {
    const text = e.clipboardData.getData('text')
    if (!data || !/\S[\n\t,;]+\S/.test(text)) return
    e.preventDefault()
    setList(findSkus(data, text))
  }
  const all = rows.length > 0 && rows.every((r) => picked.has(r.key))
  const size = touch ? undefined : 'sm' as const
  return (
    <Modal open onClose={onClose} title={title} size="md" sheet returnFocusTo={() => opener?.current} footer={(
      <>
        <Button size={size} touch={touch} heldReason={rows.length ? null : 'There is no product here'} onClick={() => setPicked((was) => { const next = new Set(was); for (const r of rows) { if (all) next.delete(r.key); else next.add(r.key) } return next })}>{all ? 'Untick these' : `Tick all ${rows.length}`}</Button>
        <span className="grow" />
        <Button size={size} touch={touch} variant="primary" heldReason={picked.size || list?.found.length ? null : 'Tick a product first'} onClick={() => { onAdd([...(list?.found ?? []), ...(data?.rows ?? []).filter((r) => picked.has(r.key)).map(pickedOf)]); onClose() }}>{list?.found.length ? `Add ${many(list.found.length + picked.size, 'line')}` : picked.size ? `Add ${many(picked.size, 'product')}` : 'Add'}</Button>
      </>
    )}>
      <div className={s.picker}>
        <div className={s.pickerTop}>
          <Input type="search" size={size} touch={touch} data-autofocus fieldClassName={s.pickerSearch} aria-label="Search a product or SKU" placeholder="Product or SKU, or paste a list" leadingIcon={<Search size={14} aria-hidden />} value={search} onPaste={paste} onChange={(e) => setSearch(e.target.value)} />
          <Listbox size={size ?? 'md'} ariaLabel="Type" value={type} onChange={setType} emptyLabel="All types" options={(data?.types ?? []).map((t) => ({ value: t, label: t }))} width={150} />
          {brands.length > 1 && <Listbox size={size ?? 'md'} ariaLabel="Brand" value={brand} onChange={setBrand} emptyLabel="All brands" options={brands.map((one) => ({ value: one, label: one }))} width={150} />}
        </div>
        {list && <Banner tone={list.missing.length ? 'warning' : 'success'} title={`${list.found.length} of ${list.found.length + list.missing.length} SKUs found`} onDismiss={() => setList(null)}>{list.missing.length ? `Not here: ${list.missing.slice(0, 8).join(', ')}${list.missing.length > 8 ? ` and ${list.missing.length - 8} more` : ''}` : 'Press “Add” to take them.'}</Banner>}
        <GridDensityProvider value="compact"><div className={s.pickerList}>
          {!data ? (error ? <EmptyState title="The products could not be read" description={error} /> : [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={44} />))
            : rows.length === 0 ? <EmptyState title="Nothing fits" description="Try another word." />
              : rows.slice(0, FIRST).map((r) => (
                <PressableRow key={r.key} active={picked.has(r.key)} onClick={() => press(r.key)} leading={<Thumbnail src={r.photo} alt="" />} label={`${shortTitle(r.name)}${r.colour ? `, ${r.colour}` : ''}`}>
                  <span className={s.pickerSub}>{many(r.sizes.length, 'size')} · {r.sold} sold in 30 d{picked.has(r.key) && <Check size={16} aria-hidden />}</span>
                </PressableRow>
              ))}
          {rows.length > FIRST && <p className={s.muted}>And {rows.length - FIRST} more. Type a word to find them, or tick all.</p>}
        </div></GridDensityProvider>
      </div>
    </Modal>
  )
}
