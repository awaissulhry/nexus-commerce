'use client'

/** The lines of a file, before they go and after: what changes, from what to what, and what happens with it. 25 at a time. */
import { useMemo, useState, type ReactNode } from 'react'
import { Listbox, Pagination } from '@/design-system/components'
import { Tag, type TagTone } from '@/design-system/primitives'
import { Table } from '../../_parts/Table'
import { count } from '../../campaigns/_manager/format'
import type { Change } from './look'
import { inLineOrder, LINE_ORDERS, type LineOrder } from './order'

export interface TableLine { row: number; name: string; /** Campaign, keyword…: only to sort by. */ kind?: string; changes: Change[]; words: string; tone: TagTone; says: ReactNode; muted?: boolean }
const SHOW = 25
/** A line with two changes stands in two rows: a long name goes on in its own cell, and each value stays beside its word. */
const rowsOf = (l: TableLine): Array<Change | null> => (l.changes.length ? [...l.changes] : [null])

/** The order of the lines: the card keeps it, so a filter does not lose it. It stands beside “Show”. */
export function OrderPick({ value, onChange }: { value: LineOrder; onChange: (o: LineOrder) => void }) { return <Listbox size="sm" width={180} ariaLabel="Order of the lines" value={value} onChange={(v) => onChange(v as LineOrder)} options={LINE_ORDERS.map((o) => ({ ...o }))} /> }

export function ChangesTable({ lines: some, order = 'row', all, what = 'changes', rest }: { lines: readonly TableLine[]; order?: LineOrder; /** How many there are without the filter. */ all: number; what?: string; rest?: ReactNode }) {
  const lines = useMemo(() => inLineOrder(some, order), [some, order]), [page, setPage] = useState(1), pages = Math.max(1, Math.ceil(lines.length / SHOW)), at = Math.min(page, pages), part = lines.slice((at - 1) * SHOW, at * SHOW)
  return (
    <>
      <Table label="Changes" columns={['Line', 'What', 'Changes', 'Now', 'New', 'Goes?', 'Good to know']} widths={['6%', '22%', '12%', '14%', '14%', '11%', '21%']} align={['right', undefined, undefined, 'right', 'right', undefined, 'left']}
        rows={part.flatMap((l) => rowsOf(l).map((c, i) => ({ id: `${l.row}-${i}`, tone: l.muted ? 'muted' as const : undefined, cells: [
          i ? <span key="l" className="ads-muted">{count(l.row)}</span> : count(l.row), i ? <span key="n" className="ads-small ads-muted">Also in this line</span> : <b key="n" className="xl-name">{l.name}</b>, c?.words ?? '–', <span key="o" className="xl-num">{c?.now ?? '–'}</span>,
          <b key="v" className={c?.big ? 'xl-num xl-big' : 'xl-num'}>{c?.next ?? '–'}</b>, <Tag key="t" tone={l.tone}>{l.words}</Tag>, <span key="s" className="ads-sub">{(!i && l.says) || '–'}</span>,
        ] })))} />
      <div className="ads-row"><span className="ads-small ads-muted">{lines.length === 0 ? `No ${what} fit this.` : `${lines.length > SHOW ? `${count((at - 1) * SHOW + 1)} to ${count(Math.min(at * SHOW, lines.length))} of ${count(lines.length)}` : `${count(lines.length)} of ${count(all)}`} ${what} shown.`} {rest}</span><span className="ads-grow" />{pages > 1 && <Pagination page={at} pageCount={pages} onPage={setPage} />}</div>
    </>
  )
}
