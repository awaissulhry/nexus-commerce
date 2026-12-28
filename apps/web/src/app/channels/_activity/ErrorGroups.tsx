'use client'

/** The raw errors of the calls, put together: the same error counts as one line. Solved opens again by itself when it comes back; Mute and Ignore keep it away. */
import { useState } from 'react'
import { BellOff, Check, Eye, EyeOff } from 'lucide-react'
import { Banner, EmptyState } from '@/design-system/components'
import { GridCard, NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip } from '@/design-system/primitives'
import { query, send, useRead } from '../_lib/api'
import type { ErrorGroup } from '../_lib/types'
import { count, momentWords, plural } from '../_lib/words'
import { ChannelTile } from '../_parts/ChannelTile'
import s from '../activity/activity.module.css'

type Status = ErrorGroup['resolutionStatus']
interface Groups { items: ErrorGroup[]; totals: Array<{ status: Status; count: number }> }
const TABS: ReadonlyArray<[Status, string]> = [['ACTIVE', 'To solve'], ['RESOLVED', 'Solved'], ['MUTED', 'Muted'], ['IGNORED', 'Ignored']]
const SAID: Record<Status, string> = { ACTIVE: 'It stands on the list again.', RESOLVED: 'Solved. It opens again if the error comes back.', MUTED: 'Muted.', IGNORED: 'Ignored.' }
type Cell = ICellRendererParams<ErrorGroup>
const ROW_ID = (p: { data: ErrorGroup }) => p.data.id
const plain = (v: string) => v.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()

export function ErrorGroups({ channel, names, may, narrow, tools, onDone, onFailed }: { channel: string; /** Channel code → its name. */ names: ReadonlyMap<string, string>; may: boolean; narrow: boolean; tools: React.ReactNode; onDone: (words: string, back?: () => Promise<string | null>) => void; onFailed: (words: string) => void }) {
  const [status, setStatus] = useState<Status>('ACTIVE')
  const read = useRead<Groups>(query('/sync-logs/error-groups', { status, channel, limit: 200 }), 30_000)
  const put = (id: string, to: Status) => send('POST', `/sync-logs/error-groups/${id}/resolve`, { status: to })
  const set = async (g: ErrorGroup, to: Status) => {
    read.set((v) => ({ ...v, items: v.items.filter((x) => x.id !== g.id) }))
    const { error } = await put(g.id, to)
    void read.reload()
    if (error) onFailed(error)
    else onDone(SAID[to], async () => { const back = await put(g.id, g.resolutionStatus); void read.reload(); return back.error })
  }
  const held = may ? null : 'You do not have the right for this. Ask the owner.'
  const buttons = (g: ErrorGroup) => <span className={s.kind}>
    {g.resolutionStatus === 'ACTIVE' ? <>
      <Button size="sm" heldReason={held} onClick={() => void set(g, 'RESOLVED')}><Check size={12} aria-hidden /> Solved</Button>
      <Button size="sm" variant="quiet" heldReason={held} onClick={() => void set(g, 'MUTED')}><BellOff size={12} aria-hidden /> Mute</Button>
      <Button size="sm" variant="quiet" heldReason={held} title="Never show this error again" onClick={() => void set(g, 'IGNORED')}><EyeOff size={12} aria-hidden /> Ignore</Button>
    </> : <Button size="sm" heldReason={held} onClick={() => void set(g, 'ACTIVE')}><Eye size={12} aria-hidden /> Open again</Button>}
  </span>
  const cols: ColDef<ErrorGroup>[] = [
    { colId: 'words', headerName: 'Error', flex: 1.6, minWidth: 260, sortable: false, cellRenderer: ({ data }: Cell) => data && <span className={s.two}><span title={data.sampleMessage ?? undefined}>{data.sampleMessage || data.errorCode || plain(data.errorType ?? 'Unknown error')}</span><small>{plain(data.operation)}{data.errorCode ? `, code ${data.errorCode}` : ''}{data.notes ? `. Note: ${data.notes}` : ''}</small></span> },
    { colId: 'channel', headerName: 'Channel', width: 130, sortable: false, cellRenderer: ({ data }: Cell) => data && <span className={s.kind}><ChannelTile size="sm" channel={data.channel} /> {names.get(data.channel) ?? data.channel}</span> },
    { colId: 'count', headerName: 'Times', width: 86, sortable: false, valueGetter: (p) => (p.data ? count(p.data.count) : '') },
    { colId: 'last', headerName: 'Last time', width: 150, sortable: false, valueGetter: (p) => (p.data ? momentWords(new Date(p.data.lastSeen), new Date()) : '') },
    { colId: 'first', headerName: 'First time', width: 150, sortable: false, valueGetter: (p) => (p.data ? momentWords(new Date(p.data.firstSeen), new Date()) : '') },
    { colId: 'act', headerName: '', width: 316, sortable: false, cellRenderer: ({ data }: Cell) => data && buttons(data) },
  ]
  const n = (id: Status) => read.data?.totals.find((t) => t.status === id)?.count ?? 0
  const chips = <>{TABS.map(([id, label]) => <FilterChip key={id} pressed={status === id} count={read.data ? n(id) : undefined} onClick={() => setStatus(id)}>{label}</FilterChip>)}</>
  const body = read.error && !read.data ? <div className={s.state}><Banner tone="danger" title="The errors could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner></div>
    : read.data?.items.length === 0 ? <div className={s.state}><EmptyState title={status === 'ACTIVE' ? 'No error in the last 7 days' : 'Nothing here'} /></div> : null
  if (narrow) return <><div className={s.chips}>{chips}</div>{body ?? <GridCardList<ErrorGroup> label="Errors" rows={read.data?.items ?? null} rowId={(g) => g.id} columns={cols} />}</>
  return (
    <GridCard className={s.card} toolbar={<GridToolbar count={<b className={s.count}>{read.data ? plural(read.data.items.length, 'error') : 'Reading…'}</b>} right={tools}>{chips}</GridToolbar>}>
      {body ?? <NexusGrid<ErrorGroup> rowData={read.data?.items} columnDefs={cols} getRowId={ROW_ID} density="compact" rows="two-line" fill />}
    </GridCard>
  )
}
