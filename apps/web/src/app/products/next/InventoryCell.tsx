'use client'

/**
 * The stock of one row: your own number over Amazon's. Amazon's number is read only (the lock), never edited.
 *
 * A press on a product or a variation opens its warehouses right under the cell: type a count, Enter saves, Undo is in the
 * message. It is the stock window's own read and write (`useInventoryEditor`: the count is checked against the number the
 * person saw), with its own reasons; a saved number goes on to the channels exactly as from that window. A family has no
 * stock of its own: its press opens the stock window with all its variations, as before.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ExternalLink, Lock } from 'lucide-react'
import type { ProductRow } from '../_types'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { poolSourceSentence } from '@/app/_shared/stock-pool/PoolSourceTag'
import { DetailPopover, Listbox, useNarrow } from '@/design-system/components'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import { countProblem } from '@/lib/typed-count'
import { countedStock } from '@nexus/shared/products-grid'
import { DEFAULT_REASON, REASON_OPTIONS, farFrom, movedWords, stockLevelOf, type MatrixModel } from './inventoryEditor.logic'
import { useInventoryEditor } from './useInventoryEditor'
import { useProductCellActions } from './cells/cellActions'
import { SoftValue } from './cells/SoftValue'
import styles from './cells/cells.module.css'

const n = (value: number) => value.toLocaleString('en-GB')

function Numbers({ row }: { row: ProductRow }) {
  const split = row.fbaStock != null || row.fbmStock != null
  const own = split ? row.fbmStock ?? 0 : row.totalStock
  // The same rule as the Stock filter and the chip "Out of stock": the coloured number is the one they count.
  const counted = countedStock({ own, amazon: row.fbaStock ?? 0, fulfilment: row.fulfillmentMethod }), level = stockLevelOf(counted.pieces, row.lowStockThreshold)
  return (
    <span className={styles.stock}>
      <span className={styles.stockLine}>
        <SoftValue id={row.id} value={own}><b data-level={counted.from === 'own' ? level : undefined}>{n(own)}</b></SoftValue>
        <span className={styles.stockTag}>{split ? 'FBM' : 'units'}</span>
      </span>
      {split && (
        <span className={styles.stockLine}>
          <SoftValue id={row.id} value={row.fbaStock ?? 0}><b className={styles.stockFba} data-level={counted.from === 'amazon' ? level : undefined}>{n(row.fbaStock ?? 0)}</b></SoftValue>
          <span className={styles.stockTag}>FBA</span>
          <Lock size={9} aria-hidden />
        </span>
      )}
      {/* Shared stock: the pool it sells from, labelled, never added to the own numbers. */}
      {row.poolSource && (
        <span className={styles.stockLine}><b>{n(row.poolSource.available)}</b><span className={styles.stockTag}>Shared</span></span>
      )}
    </span>
  )
}

export function InventoryCell({ row }: { row: ProductRow }) {
  const { openStock, stockHeld } = useProductCellActions()
  const family = row.isParent || (row.childCount ?? 0) > 0
  const words = `${row.sku}: ${row.fbmStock ?? row.totalStock} of your own, ${row.fbaStock ?? 0} at Amazon${row.poolSource ? `. ${poolSourceSentence(row.poolSource)}` : ''}`
  if (family || stockHeld) {
    return (
      <button type="button" className={styles.stockPress} aria-label={`Stock of ${words}. ${family ? 'Open the stock of its variations' : 'Open the stock window'}`}
        title={family ? 'Open the stock of all its variations' : 'Open the stock window'} onClick={(e) => { e.stopPropagation(); openStock(row) }}>
        <Numbers row={row} />
      </button>
    )
  }
  return (
    <DetailPopover triggerClassName={styles.stockPress} hoverDelay={0} label={`Stock of ${row.sku}`} triggerLabel={`Stock of ${words}. Set the count`} trigger={<Numbers row={row} />}>
      {({ close }) => <StockPanel row={row} close={close} />}
    </DetailPopover>
  )
}

function StockPanel({ row, close }: { row: ProductRow; close: (options?: { returnFocus?: boolean }) => void }) {
  const { openStock, stockSaved } = useProductCellActions()
  const phone = useNarrow()
  const { loading, error, model, reload, applyBatch } = useInventoryEditor(row)
  const [draft, setDraft] = useState<StockDraft>({})
  const [reason, setReason] = useState<string>(DEFAULT_REASON)
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const first = useRef<HTMLInputElement>(null)
  const ready = !!model && !loading
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ready) return
    // The panel grew with its warehouses: the DS popover finds its place again on a scroll, else it hung out of a phone's screen.
    panel.current?.dispatchEvent(new Event('scroll'))
    first.current?.focus()
    first.current?.select()
  }, [ready])

  const cells = model?.rows[0]?.cells ?? {}
  const changes = plan(model, draft)
  // An emptied field changes nothing; a text that is no count holds Save and says what to type.
  const bad = Object.values(draft).flatMap(({ text }) => (text.trim() === '' ? [] : countProblem(text) ?? []))[0] ?? null
  /** The stock moved while the person typed: nothing is written before they said what to do with it. */
  const moved = changes.find((c) => c.before !== c.now)
  const save = async () => {
    if (saving || bad || moved) return
    if (changes.length === 0) { close({ returnFocus: true }); return }
    await write(changes)
  }
  /** "Yes": the typed count goes over the number that stands there now. Another one that moved is asked about next. */
  const saveOver = async (one: (typeof changes)[number]) => {
    const list = changes.map((c) => (c === one ? { ...c, before: c.now } : c))
    setDraft((d) => ({ ...d, [one.locationId]: { ...d[one.locationId], seen: one.now } }))
    if (!saving && !bad && list.every((c) => c.before === c.now)) await write(list)
  }
  const write = async (list: typeof changes) => {
    setSaving(true)
    setRefused(null)
    const answer = await applyBatch({ reason, changes: list.map((c) => ({ productId: row.id, locationId: c.locationId, value: c.after, expected: c.before })) })
    setSaving(false)
    if (!answer.ok) { setRefused(answer.error); return }
    const no = answer.results.filter((r) => !r.ok)
    for (const c of list) if (answer.results.some((r) => r.ok && !r.noop && r.locationId === c.locationId)) stockSaved(row, c)
    if (no.length) {
      // What was saved is no draft any more. A count that moved keeps its text: the question stands beside it (`moved`).
      setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => no.some((r) => r.locationId === id))))
      const why = no.filter((r) => r.code !== 'STALE_ON_HAND')
      if (why.length) setRefused(why.map((r) => r.error ?? 'Not saved').join(' '))
      return
    }
    close({ returnFocus: true })
  }
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void save() } }

  return (
    <div ref={panel} className={styles.stockPanel}>
      <div className="nds-detailpop-h">Stock of {row.sku}</div>
      {!model && loading && <div role="status" aria-label="Reading the stock" className={styles.stockRows}><Skeleton height={28} /><Skeleton height={28} /></div>}
      {error && <p className={styles.placeFail} role="alert">{error} <Button size="xs" onClick={() => void reload()}>Try again</Button></p>}
      {model && (
        <div className={styles.stockRows} onKeyDown={onKeyDown}>
          {model.columns.filter((c) => c.editable).map((c, i) => {
            const cell = cells[c.locationId]
            const onHand = cell?.quantity ?? 0
            const next = changes.find((change) => change.locationId === c.locationId)
            const far = next ? farFrom(next.before, next.after) : null
            return (
              <label key={c.locationId} className={styles.stockRow}>
                <span className={styles.placeWhat}><b>{c.locationCode}</b><span className={far ? styles.stockFar : undefined}>{far ?? (cell?.reserved ? `${n(cell.reserved)} reserved, ${n(cell.available)} free` : 'nothing reserved')}</span></span>
                <Input ref={i === 0 ? first : undefined} size="sm" touch={phone} inputMode="numeric" fieldClassName={styles.stockInput} aria-label={`On hand at ${c.locationCode}, was ${onHand}`}
                  value={draft[c.locationId]?.text ?? String(onHand)} onFocus={(e) => e.currentTarget.select()} onChange={(e) => { const text = e.target.value; setDraft((d) => typeInto(d, c.locationId, text, onHand)) }} />
              </label>
            )
          })}
          {model.columns.filter((c) => !c.editable && cells[c.locationId]).map((c) => (
            <div key={c.locationId} className={styles.stockRow}>
              <span className={styles.placeWhat}><b>{c.locationName}</b><span>{c.locationType === 'AMAZON_FBA' ? 'Amazon counts it' : 'read only'}</span></span>
              <span className={styles.stockFixed}><Lock size={11} aria-hidden /> {n(cells[c.locationId].quantity)}</span>
            </div>
          ))}
        </div>
      )}
      {bad && <p className={styles.placeFail} role="alert">{bad}</p>}
      {model && (
        <div className={styles.stockFoot}>
          <Listbox size="sm" width={156} ariaLabel="Reason" options={[...REASON_OPTIONS]} value={reason} onChange={setReason} />
          <Button size="sm" touch={phone} variant="primary" heldReason={saving ? 'Saving…' : bad ? 'Type a whole number first' : moved ? 'The stock moved: say yes or no first' : changes.length === 0 ? 'Type a new count first' : null} onClick={() => void save()}><SteadyWords now={saving ? 'Saving…' : 'Save'} all={['Save', 'Saving…']} /></Button>
        </div>
      )}
      {/* Under the button, never over it: Save stays where the hand is. */}
      {refused && <p className={styles.placeFail} role="alert">{refused}</p>}
      {moved && (
        <p className={styles.placeFail} role="alert">{moved.code}: {movedWords(moved.before, moved.now, moved.after)}{' '}
          <Button size="xs" touch={phone} heldReason={saving ? 'Saving…' : null} onClick={() => void saveOver(moved)}>Yes, write {n(moved.after)}</Button>{' '}
          <Button size="xs" touch={phone} onClick={() => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => id !== moved.locationId)))}>No, keep {n(moved.now)}</Button></p>
      )}
      <p className={styles.stockNote}>A saved count goes to the channels.
        {' '}<Button variant="link" size="xs" inline onClick={() => { close(); openStock(row) }}>Open the stock window <ExternalLink size={10} aria-hidden /></Button></p>
    </div>
  )
}

/** What is typed in each field, and the number that stood there at its first key: a sale since then moves the stock, never this number. */
export type StockDraft = Readonly<Record<string, { text: string; seen: number }>>
export const typeInto = (draft: StockDraft, locationId: string, text: string, onHand: number): StockDraft => ({ ...draft, [locationId]: { text, seen: draft[locationId]?.seen ?? onHand } })

/** The typed counts that differ from what the server holds: `before` = what the person saw, `now` = what stands there. Exported for its test. */
export function plan(model: MatrixModel | null, draft: StockDraft): Array<{ locationId: string; code: string; before: number; now: number; after: number }> {
  if (!model) return []
  return model.columns.flatMap((c) => {
    const typed = draft[c.locationId], text = typed?.text.trim()
    const now = model.rows[0]?.cells[c.locationId]?.quantity ?? 0
    if (!c.editable || !text || !/^\d+$/.test(text) || Number(text) === now) return []
    return [{ locationId: c.locationId, code: c.locationCode, before: typed.seen, now, after: Number(text) }]
  })
}
