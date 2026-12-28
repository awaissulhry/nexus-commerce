'use client'

/** The last 25 files for Amazon, and the way back of each. */
import { useEffect, useMemo, useState } from 'react'
import { Download, Undo2 } from 'lucide-react'
import { Banner, EmptyState, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { Button, Tag, ToolbarButton } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { count, whenCap } from '../../campaigns/_manager/format'
import { read, type Read } from '../../rules-automation/_maker/api'
import { CREATE } from '../_makers/MakerShell'
import { Planned } from '../_makers/parts'
import { FILE_ORDERS, inFileOrder, type FileOrder } from './order'
import { askedOf, BACK_HOURS, backOf, backParts, byName, MOST_LINES, resultOf, type FileJob, type SentRow } from './look'

export type Files = { items: FileJob[] }
export interface BackAsk { id: string; name: string; /** Known on the page of the file; else they are read. */ rows: SentRow[] | null }

export function FilesBefore({ files, shown, busy, closed, onBack, onChecked }: { /** Why this person may not open a file, or take one back. */ closed: { look: string | null; back: string | null }; files: Read<Files>; /** The file that is open above. */ shown: string | null; busy: boolean; onBack: (a: BackAsk) => void; onChecked: (id: string, name: string | null) => void }) {
  const [order, setOrder] = useState<FileOrder>('when-'), items = useMemo(() => inFileOrder(files.data?.items ?? [], order), [files.data, order]), { again } = files, moving = items.some((j) => j.way?.waits || j.status === 'PROCESSING' || j.status === 'APPLYING')
  useEffect(() => { if (!moving) return; const t = setInterval(again, 8000); return () => clearInterval(t) }, [moving, again])
  return (
    <section className="ads-card"><div className="hd"><div className="t"><h3>Files before</h3><p>The last 25 files for Amazon. Take back works for {BACK_HOURS} hours. The address of “Look” can be sent to somebody.</p></div>{items.length > 1 && <Listbox size="sm" width={210} ariaLabel="Order of the files" value={order} onChange={(v) => setOrder(v as FileOrder)} options={FILE_ORDERS.map((o) => ({ ...o }))} />}</div>
      {files.state === 'notRead' && !files.data ? <NotRead what="The files of before" onRetry={again}>Nothing is lost.</NotRead> : !files.data ? <ReadingLines rows={3} label="the files of before" />
        : !items.length ? <EmptyState title="No files yet" description="Every file you bring in stands here, with what it changed and the way back." />
          : <Table label="Files" columns={['File', 'When', 'By', 'Changes', 'Result', '']} widths={['27%', '14%', '12%', '9%', '16%', '22%']} align={[undefined, undefined, undefined, 'right', undefined, 'right']} rows={items.map((j) => { const r = resultOf(j), back = backOf(j); return { id: j.id, cells: [
            <b key="f" className="xl-name">{j.filename ?? 'No name'}</b>, whenCap(j.createdAt), byName(j), askedOf(j) ? count(askedOf(j)) : '–', <Tag key="r" tone={r.tone}>{r.words}</Tag>,
            <span key="a" className="ads-row tight mk-end">{'until' in back && <Button size="sm" heldReason={closed.back ?? (busy ? 'One moment…' : null)} onClick={() => onBack({ id: j.id, name: j.filename ?? 'this file', rows: null })}><Undo2 size={13} aria-hidden /> Take back…</Button>}
              {closed.look || shown === j.id ? <Button size="sm" heldReason={closed.look ?? 'It is open above'}>Look</Button> : <Button size="sm" asChild><AdsLink href={`${CREATE}?tab=excel&job=${encodeURIComponent(j.id)}`} aria-label={`Look at ${j.filename ?? 'this file'}`}>Look</AdsLink></Button>}
              {j.totalRows > 0 && !closed.look && <ToolbarButton size="sm" icon={<Download size={14} />} label={`Checked file of ${j.filename ?? 'this file'}`} onClick={() => onChecked(j.id, j.filename)} />}</span>] } })} />}
      {files.state === 'notRead' && files.data && <p className="ads-check warn"><span>This list is a little old: Nexus could not read it again. <Button variant="link" inline onClick={again}>Try again</Button></span></p>}
      <p className="ads-small ads-sub">Files for eBay are not kept, and cannot go back: <Planned /> Until then: History of the campaign in the <AdsLink className="ads-link" href="/marketing/ads/campaigns?chs=ebay">Ad Manager</AdsLink>.</p>
    </section>
  )
}

/** Asks first: what goes back, what is archived because it was new, and what is gone for ever. */
export function BackWindow({ ask, busy, onClose, onBack }: { ask: BackAsk; busy: boolean; onClose: () => void; onBack: () => void }) {
  const [rows, setRows] = useState<SentRow[] | null>(ask.rows), [bad, setBad] = useState(false), [round, setRound] = useState(0)
  useEffect(() => { if (ask.rows) return; const stop = new AbortController(); setBad(false); read<{ rows: SentRow[] }>(`bulk/import/${encodeURIComponent(ask.id)}?status=SUCCESS&limit=${MOST_LINES}`, stop.signal).then((a) => setRows(a.rows)).catch(() => { if (!stop.signal.aborted) setBad(true) }); return () => stop.abort() }, [ask, round])
  const p = useMemo(() => (rows ? backParts(rows) : null), [rows]), many = (rows?.length ?? 0) >= MOST_LINES, all = p ? p.back + p.made : 0, plus = many ? '+' : ''
  const lines: Array<[string, string]> = p ? [...(p.back ? [[`${count(p.back)}${plus}`, 'Go back to the old value'] as [string, string]] : []), ...(p.made ? [[`${count(p.made)}${plus}`, 'New ones: they are archived. Amazon has no other way'] as [string, string]] : []), ...(p.ever ? [[`${count(p.ever)}${plus}`, 'Archived for ever. They stay away'] as [string, string]] : []), ['?', 'What somebody changed again since then stays as it is now. You see it after']] : []
  return (
    <Modal open onClose={onClose} busy={busy} size="md" title="Take back this file?" subtitle={`${ask.name}. Each line gets the value it had before the file.`} footer={<><Button onClick={onClose} heldReason={busy ? 'It is going back' : null}>No</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'It is going back' : !p ? 'Reading the lines…' : all ? null : 'Nothing of it can go back'} onClick={onBack}>{busy ? 'Taking back…' : all ? `Take back ${count(all)}${plus}` : 'Take back'}</Button></>}>
      <div className="ads-col ads-gap">
        {bad ? <NotRead what="The lines of this file" onRetry={() => setRound((n) => n + 1)}>Nothing went back yet.</NotRead> : !p ? <ReadingLines rows={3} label="the lines" /> : <SummaryTable label="Take back" density="roomy" stackOnPhone={false} columns={['Lines', 'What happens']} widths={['24%', '76%']} align={[undefined, 'left']} rows={lines.map((l) => ({ id: l[1], cells: [<b key="n">{l[0]}</b>, l[1]] }))} />}
        {p && p.woken > 0 && <Banner tone="info" title={`${count(p.woken)}${plus} that the file paused ${p.woken === 1 && !many ? 'starts' : 'start'} again`}>The ads need up to an hour until they run as before.</Banner>}
      </div>
    </Modal>
  )
}
