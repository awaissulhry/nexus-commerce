'use client'

/**
 * Read live (Owner, 2026-09-26: "the ability to read whatever is currently live on the channel").
 *
 * Reads ONE destination (channel × market × account × listing alias) from the channel now — nothing is sent — and shows it beside
 * what this sheet holds. Since 2026-12-24 each different text and fact has a tick: "Take 3 over" writes the live values into the
 * sheet like typed ones (the same checks, the same question before a shared text changes, one step of Undo). The route and the shape are the publish review's own
 * (`GET /api/products/:id/live-read`, `@nexus/shared/live-read`), so the sheet and the review can never disagree.
 */
import { clock, dateWords } from '../../../../../channels/_lib/words'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { LiveRead } from '@nexus/shared/live-read'
import { Banner, Drawer } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Pill, Spinner } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { comparisonSummary, contentRows, errorGroups, readableReason, takeCells, variationRows, type AxisLink, type LiveContentRow, type LiveVariantRow, type NexusVariant, type TakeCell } from './liveReadModel'
import styles from './live-read.module.css'

export interface LiveReadTarget { productId: string; channel: string; channelLabel: string; marketplace: string; accountId: string; aliasKey: string }

type Load = { status: 'loading' } | { status: 'ready'; read: LiveRead } | { status: 'error'; message: string }

const VARIANT_STATE = { live: { tone: 'success', label: 'Live' }, missing: { tone: 'warning', label: 'Not on the channel' }, extra: { tone: 'warning', label: 'Only on the channel' } } as const
const CONTENT_STATE = {
  same: { tone: 'success', label: 'Same' }, differs: { tone: 'warning', label: 'Differs' }, 'not-compared': { tone: 'neutral', label: 'Not compared' },
  absent: { tone: 'neutral', label: 'Not on the channel' }, unread: { tone: 'danger', label: 'Could not read' },
} as const

export function liveReadUrl(target: LiveReadTarget): string {
  const params = new URLSearchParams({ channel: target.channel, marketplace: target.marketplace, accountId: target.accountId })
  if (target.aliasKey) params.set('aliasKey', target.aliasKey)
  return `${getBackendUrl()}/api/products/${encodeURIComponent(target.productId)}/live-read?${params}`
}

/** One side of the comparison. A long text scrolls in its cell; its code comes on a press, for both sides at once. */
function Side({ row, side, code, onCode }: { row: LiveContentRow; side: 'live' | 'nexus'; code: boolean; onCode?: () => void }) {
  const note = side === 'live' && row.note && <span className={styles.was}>{row.note}</span>
  if (!row.code) return note ? <span className={styles.cell}><span className={styles.wrap}>{row[side] ?? '—'}</span>{note}</span> : <span className={styles.wrap}>{row[side] ?? '—'}</span>
  const value = code ? row.code[side] : row[side], name = `${row.label}, ${side === 'live' ? 'on the channel' : 'in Nexus'}${code ? ', the code' : ''}`
  return <span className={styles.cell}>
    <span className={styles.text} data-code={code || undefined} role="region" aria-label={name} tabIndex={0}>{value ?? '—'}</span>
    {note}
    {onCode && <Button variant="quiet" inline size="sm" className={styles.codeButton} aria-pressed={code} onClick={onCode}>{code ? 'Show the words' : 'Show the code'}</Button>}
  </span>
}

export function LiveReadDrawer({ open, onClose, target, links, nexusVariants, nexusContent, language, labels, takeOver, held = null, onUndo }: {
  open: boolean
  onClose: () => void
  target: LiveReadTarget
  links: AxisLink[]
  nexusVariants: NexusVariant[]
  nexusContent: Record<string, unknown>
  /** The language of the sheet's plain columns. */
  language?: string | null
  /** The sheet's column names by key, for the fields both sides hold. */
  labels?: Readonly<Record<string, string>>
  /** Writes cells into the sheet; answers the columns it could not write. Absent: this sheet cannot take over. */
  takeOver?: (cells: readonly TakeCell[]) => string[]
  held?: string | null
  onUndo?: () => void
}) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set()), [took, setTook] = useState<{ words: string; refused: string[] } | null>(null)
  const read = useCallback(async () => {
    setLoad({ status: 'loading' }); setPicked(new Set()); setTook(null)
    try {
      const response = await fetch(liveReadUrl(target), { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(60_000) })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : `The channel did not answer. Press “Read again”.`)
      setLoad({ status: 'ready', read: body as LiveRead })
    } catch (error) {
      setLoad({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }, [target])
  useEffect(() => { if (open) void read() }, [open, read])

  const ready = load.status === 'ready' ? load.read : null
  const variants = useMemo(() => ready ? variationRows(ready, links, nexusVariants) : [], [ready, links, nexusVariants])
  const content = useMemo(() => ready ? contentRows(ready, nexusContent, labels, language) : [], [ready, nexusContent, labels, language])
  const axes = ready?.variations?.axes ?? []
  /** What each different field would write; a field that writes nothing has no tick. */
  const takes = useMemo(() => new Map(ready && takeOver ? content.flatMap(row => { const cells = row.state === 'differs' ? takeCells(ready, row.field, nexusContent, language) : []; return cells.length ? [[row.field, cells] as const] : [] }) : []), [ready, takeOver, content, nexusContent, language])
  const chosen = [...takes].filter(([field]) => picked.has(field)), count = chosen.length
  const take = () => {
    if (!takeOver) return
    const refused = takeOver(chosen.flatMap(([, cells]) => cells)), names = [...new Set(refused.map(colId => labels?.[colId] ?? colId))]
    const done = chosen.filter(([, cells]) => cells.some(cell => !refused.includes(cell.colId))).length
    setTook({ words: done ? `${done} ${done === 1 ? 'value' : 'values'} went into the sheet, for this listing only. Nothing was sent.` : 'Nothing went into the sheet.', refused: names }); setPicked(new Set())
  }

  /** The descriptions that show their HTML; else the words a buyer reads. */
  const [code, setCode] = useState<ReadonlySet<string>>(() => new Set())
  const flipCode = (field: string) => setCode(now => { const next = new Set(now); if (!next.delete(field)) next.add(field); return next })

  const variantColumns: Array<Column<LiveVariantRow>> = [
    { key: 'sku', label: 'SKU', render: row => row.sku },
    { key: 'state', label: 'On the channel', render: row => <Pill tone={VARIANT_STATE[row.state].tone}>{VARIANT_STATE[row.state].label}</Pill> },
    ...axes.map((axis, i): Column<LiveVariantRow> => ({ key: `axis:${axis}`, label: axis, render: row => {
      const cell = row.cells[i]
      return <span className={styles.cell}>
        <span>{cell.live ?? '—'}</span>
        {cell.differs && <span className={styles.was}>Nexus: {cell.nexus}</span>}
        {cell.live == null && cell.nexus != null && <span className={styles.was}>Nexus: {cell.nexus}</span>}
      </span>
    } })),
    { key: 'price', label: 'Price', render: row => row.price, numeric: true },
    { key: 'stock', label: 'Available', render: row => row.stock, numeric: true },
  ]
  const contentColumns: Array<Column<LiveContentRow>> = [
    { key: 'field', label: 'Field', width: 112, render: row => row.label },
    { key: 'live', label: 'Live', width: 224, render: row => <Side row={row} side="live" code={code.has(row.field)} onCode={() => flipCode(row.field)} /> },
    { key: 'nexus', label: 'Nexus', width: 224, render: row => <Side row={row} side="nexus" code={code.has(row.field)} /> },
    { key: 'state', label: 'Compared', width: 118, render: row => <Pill tone={CONTENT_STATE[row.state].tone}>{CONTENT_STATE[row.state].label}</Pill> },
  ]

  return (
    <Drawer open={open} onClose={onClose} side="right" width={760} resizable
      title={`Live on ${target.channelLabel}`}
      subtitle={ready ? `Read ${dateWords(new Date(ready.readAt))}, ${clock(new Date(ready.readAt))} · nothing was sent` : 'Nothing is sent'}
      footer={<>
        <Button variant="secondary" size="sm" onClick={() => void read()} disabled={load.status === 'loading'}>Read again</Button>
        {takes.size > 0 && <Button variant="primary" size="sm" heldReason={held ?? (count ? null : 'Tick what is right on the channel.')} onClick={take}>{count ? `Take ${count} over` : 'Take over'}</Button>}
      </>}>
      <div className={styles.body}>
        {load.status === 'loading' && <div className={styles.loading}><Spinner /> Reading the listing from the channel…</div>}
        {load.status === 'error' && <Banner tone="danger" title="The channel could not be read">{readableReason(load.message)} Nothing was changed.</Banner>}
        {ready && <>
          {ready.errors.length > 0 && <Banner tone="warning" title={`${ready.errors.length} ${ready.errors.length === 1 ? 'part' : 'parts'} could not be read`}>
            <ul className={styles.errors}>{errorGroups(ready.errors).map((g, i) => <li key={i}>{g.label}: {g.reason}{g.names.length > 0 && <span className={styles.names}>{g.names.join(', ')}</span>}</li>)}</ul>
          </Banner>}
          {took && <Banner tone={took.refused.length ? 'warning' : 'success'} title={took.words} action={onUndo && <Button size="sm" onClick={() => { onUndo(); setTook(null) }}>Undo</Button>}>
            {took.refused.length ? `Not taken, because the sheet locks it or it would change every channel: ${took.refused.join(', ')}.` : 'Look at them in the sheet. “Publish” sends them when you say so.'}
          </Banner>}
          <p className={styles.meta}>{comparisonSummary(variants, content)}{takes.size > 0 && ' Tick what is right on the channel, and it goes into Nexus.'}</p>
          {ready.variations && <section className={styles.section} aria-labelledby="live-read-variations">
            <h3 id="live-read-variations" className={styles.heading}>Variations</h3>
            <DataGrid ariaLabel="Live variations" columns={variantColumns} rows={variants} rowKey={row => row.sku} />
          </section>}
          {content.length > 0 && <section className={styles.section} aria-labelledby="live-read-content">
            <h3 id="live-read-content" className={styles.heading}>Content</h3>
            <DataGrid ariaLabel="Live content" columns={contentColumns} rows={content} rowKey={row => row.field}
              {...(takes.size ? { selectable: true, selected: picked as Set<string>, onSelectedChange: setPicked, rowSelectable: (row: LiveContentRow) => takes.has(row.field) } : {})} />
          </section>}
        </>}
      </div>
    </Drawer>
  )
}
