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
const each = (changes: readonly Change[], what: (c: Change) => ReactNode) => changes.length ? <span className="xl-each">{changes.map((c) => <span key={c.field}>{what(c)}</span>)}</span> : '–'

/** The order of the lines: the card keeps it, so a filter does not lose it. It stands beside “Show”. */
export function OrderPick({ value, onChange }: { value: LineOrder; onChange: (o: LineOrder) => void }) { return <Listbox size="sm" width={180} ariaLabel="Order of the lines" value={value} onChange={(v) => onChange(v as LineOrder)} options={LINE_ORDERS.map((o) => ({ ...o }))} /> }

export function ChangesTable({ lines: some, order = 'row', all, what = 'changes', rest }: { lines: readonly TableLine[]; order?: LineOrder; /** How many there are without the filter. */ all: number; what?: string; rest?: ReactNode }) {
  const lines = useMemo(() => inLineOrder(some, order), [some, order]), [page, setPage] = useState(1), pages = Math.max(1, Math.ceil(lines.length / SHOW)), at = Math.min(page, pages), part = lines.slice((at - 1) * SHOW, at * SHOW)
  return (
    <>
      <Table label="Changes" columns={['Line', 'What', 'Changes', 'Now', 'New', 'Goes?', 'Good to know']} widths={['6%', '23%', '13%', '10%', '11%', '14%', '23%']} align={['right', undefined, undefined, 'right', 'right', undefined, 'left']}
        rows={part.map((l) => ({ id: `${l.row}`, tone: l.muted ? 'muted' as const : undefined, cells: [
          count(l.row), <b key="n" className="xl-name">{l.name}</b>, <span key="c">{each(l.changes, (c) => c.words)}</span>, <span key="o" className="xl-num">{each(l.changes, (c) => c.now)}</span>,
          <b key="v" className="xl-num">{each(l.changes, (c) => <span className={c.big ? 'xl-big' : undefined}>{c.next}</span>)}</b>, <Tag key="t" tone={l.tone}>{l.words}</Tag>, <span key="s" className="ads-sub">{l.says || '–'}</span>,
        ] }))} />
      <div className="ads-row"><span className="ads-small ads-muted">{lines.length === 0 ? `No ${what} fit this.` : `${lines.length > SHOW ? `${count((at - 1) * SHOW + 1)} to ${count(Math.min(at * SHOW, lines.length))} of ${count(lines.length)}` : `${count(lines.length)} of ${count(all)}`} ${what} shown.`} {rest}</span><span className="ads-grow" />{pages > 1 && <Pagination page={at} pageCount={pages} onPage={setPage} />}</div>
    </>
  )
}
