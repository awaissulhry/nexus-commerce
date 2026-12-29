'use client'

/** What is in a file, before it goes out: its first lines say what the numbers mean, so everybody who gets it knows. */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { Banner, Card, Modal } from '@/design-system/components'
import { Button, Checkbox, SegmentedControl, Tag } from '@/design-system/primitives'
import { Swap } from '../../_parts/Swap'
import { plural } from '../_searches/words'
import { columnsOf, fileName, firstLines, type FileOf } from './file'
import { saveFile } from './saveFile'

export function FileWindow({ f, onClose }: { f: FileOf; onClose: () => void }) {
  const [lines, setLines] = useState(true), [kind, setKind] = useState<'xlsx' | 'csv'>('xlsx'), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), thin = f.share.period.truncated || f.share.period.override.belowBar
  const save = async () => { setBusy(true); setError(null); try { await saveFile(f, kind, lines); onClose() } catch (e) { setError((e as Error).message); setBusy(false) } }
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={onClose} title={`Download ${plural(f.rows.length, 'row')}`} subtitle={`${fileName(f)}.${kind}`} footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : f.rows.length ? null : 'No row is in this list'} onClick={() => void save()}><Swap icon={<Download size={14} aria-hidden />} now={busy ? 'Writing…' : 'Download'} all={['Writing…', 'Download']} /></Button></>}>
      <div className="ads-col ads-gap">
        {error && <Banner tone="danger" title="The file was not made">{error}</Banner>}
        {thin && <Banner tone="warning" title="This week is not complete, so every share in the file is too low">The file says so in its first lines. Do not compare it with a file of a full week.</Banner>}
        <div className="ads-row"><span className="ads-sub">Kind of file</span><SegmentedControl size="sm" ariaLabel="Kind of file" value={kind} onChange={(v) => setKind(v as 'xlsx' | 'csv')} options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} /></div>
        <Card header="The first lines of the file" description="So that everybody who gets the file knows what the numbers mean" headingLevel={3}><div className="ads-r-lines">{lines ? firstLines(f).map((l) => <span key={l}># {l}</span>) : <span>You switched these lines off.</span>}</div><div className="ads-r-under"><Checkbox checked={lines} onChange={(e) => setLines(e.target.checked)} label="Write these lines above the table" /></div></Card>
        <Card header="The columns" headingLevel={3}><div className="ads-h-tags">{columnsOf(f).map((c) => <Tag key={c.head}>{c.head}</Tag>)}</div></Card>
      </div>
    </Modal>
  )
}
