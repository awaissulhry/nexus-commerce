'use client'

/** Places in the normal results: Amazon does not give them to anybody, so they come from a file of the person. */
import { useState } from 'react'
import { Check } from 'lucide-react'
import { Banner, FileDropzone, Modal, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { marketName } from '../../_frame'
import { Swap } from '../../_parts/Swap'
import { emitAdsChange } from '../_shared/adsBus'
import { plural } from '../_searches/words'
import { dayWords } from '../bid/_shared/format'
import { readPlaces, rowsOfFile, type PlacesRead } from './places'
import { loadPlaces } from './rankApi'

export function PlacesFile({ markets, held, onClose }: { markets: readonly string[]; held: string | null; onClose: () => void }) {
  const [file, setFile] = useState<{ name: string; read: PlacesRead } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [done, setDone] = useState<number | null>(null)
  const take = async (f: File | undefined) => { if (!f) return; setError(null); try { setFile({ name: f.name, read: readPlaces(await rowsOfFile(f), markets) }) } catch { setError('Nexus cannot read this file. Save it as CSV or as Excel (.xlsx), and try again.') } }
  const save = async () => { setBusy(true); setError(null); const out = await loadPlaces(file!.read.good); setBusy(false); if (out.ok) { setDone(out.data.ingested); emitAdsChange('ads.rule.changed') } else setError(out.words) }
  const good = file?.read.good.length ?? 0, bad = file?.read.bad ?? []
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title="Load your places from a file" subtitle="Your place in the normal results, from another tool"
      footer={done !== null ? <><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></> : <><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={held ?? (busy ? 'One moment…' : !file ? 'Pick a file first' : good ? null : 'No line of the file is right')} onClick={() => void save()}><Swap icon={<Check size={14} aria-hidden />} now={busy ? 'Loading…' : good ? `Load ${plural(good, 'place')}` : 'Load the places'} all={['Loading…']} /></Button></>}>
      <div className="ads-col ads-gap">
        {error && <Banner tone="danger" title="Not loaded">{error}</Banner>}
        {done !== null ? <Banner tone="success" title={`${plural(done, 'place')} loaded`}>The rules about searches read them at their next check. A place older than 14 days moves no bid.</Banner>
          : file ? <><Banner tone={file.read.error ? 'danger' : bad.length ? 'warning' : 'success'} title={file.read.error ? `Nexus cannot use “${file.name}”` : `${file.name}: ${good} of ${good + bad.length} lines are good`} action={<Button size="sm" onClick={() => setFile(null)}>Another file</Button>}>{file.read.error ?? (bad.length ? `Left out: ${bad.slice(0, 4).map((b) => `line ${b.line} ${b.why}`).join(', ')}${bad.length > 4 ? `, and ${bad.length - 4} more` : ''}.` : 'Every line has a word, a market, a place and a day.')}</Banner>
            {good > 0 && <SummaryTable label="First lines" density="roomy" stackOnPhone columns={['Word', 'Market', 'Place', 'Day']} widths={['46%', '18%', '16%', '20%']} align={[undefined, undefined, 'right', 'left']} rows={file.read.good.slice(0, 5).map((r, i) => ({ id: String(i), cells: [<b key="b">{r.keyword}</b>, marketName(r.marketplace), r.organicRank, dayWords(r.capturedAt)] }))} />}</>
            : <FileDropzone accept=".csv,.xlsx" maxBytes={5 * 1024 * 1024} onFiles={(f: File[]) => void take(f[0])} />}
        <p className="ads-sub">Four columns, named in the first line: word, market, place, day. A rule about your place in the normal results reads them. A place older than 14 days moves no bid. Nexus does not show the places on this page yet: planned.</p>
      </div>
    </Modal>
  )
}
