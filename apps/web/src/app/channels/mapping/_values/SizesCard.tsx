'use client'

/** Sizes: one size in every country's system. A press on a size changes it. */
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Banner, Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { Button, Input, Pill, Skeleton, Textarea } from '@/design-system/primitives'
import { send, useRead } from '../../_lib/api'
import type { SizeEdit, SizeScale } from '../../_lib/types'
import { WordCell } from './WordCell'
import s from './values.module.css'

const SYSTEM: Record<string, string> = { ALPHA: 'Letter', EU: 'EU', IT: 'Italy', DE: 'Germany', FR: 'France', ES: 'Spain', UK: 'UK', US: 'US', CM: 'cm' }
const SYSTEMS = Object.keys(SYSTEM)
const name = (system: string) => SYSTEM[system] ?? system

export function SizesCard({ onDone, onFailed }: { onDone: (words: string, back?: () => Promise<string | null>) => void; onFailed: (words: string) => void }) {
  const read = useRead<{ scales: SizeScale[] }>('/channel-desk/sizes')
  const [picked, setPicked] = useState(''), [making, setMaking] = useState(false)
  const scales = read.data?.scales ?? [], scale = scales.find((x) => x.id === picked) ?? scales[0]
  /** The no, or null. `say: false`: the window that asked shows it itself. */
  const save = async (id: string, edits: SizeEdit[], words: string, say = true): Promise<string | null> => {
    const { data, error } = await send<{ before: SizeEdit[] }>('POST', '/channel-desk/sizes', { scale: id, edits })
    void read.reload()
    if (!data) { if (say) onFailed(error); return error }
    onDone(words, async () => { const back = await send('POST', '/channel-desk/sizes', { scale: id, edits: data.before }); void read.reload(); return back.error })
    return null
  }
  return (
    <section className={s.sizes} aria-label="Sizes">
      <header><h3>Sizes</h3>{scale && (scale.missing > 0 ? <Pill tone="warning" dot size="sm">{scale.missing} missing</Pill> : <Pill tone="success" dot size="sm">Complete</Pill>)}</header>
      {read.error && <Banner tone="danger" title="The sizes could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner>}
      {read.loading && !read.error && <Skeleton height={260} />}
      {read.data && !scale && <p className={s.muted}>No size table yet. Make one when a channel wants another size than yours, for example UK 40 for your 50.</p>}
      {scale && <>
        <Listbox ariaLabel="Size table" width="100%" size="sm" value={scale.id} onChange={setPicked} options={scales.map((x) => ({ value: x.id, label: x.label }))} />
        <SummaryTable label={scale.label} density="compact" columns={[name(scale.from), ...scale.to.map(name)]} rows={scale.rows.map((r) => ({ id: r.value, cells: [
          <b key="v">{r.value}</b>, ...scale.to.map((to) => <WordCell key={to} label={`${name(scale.from)} ${r.value} in ${name(to)}`} cell={{ state: r.cells[to] ? 'list' : 'missing', word: r.cells[to] }} placeholder={r.value} held={null} onSave={(word) => void save(scale.id.split('|')[0], [{ from: scale.from, to, value: r.value, word }], word ? `${r.value} is ${word} in ${name(to)}.` : `${r.value} has no size in ${name(to)} now.`)} />),
        ] }))} />
        <p className={s.muted}>{scale.used ? 'A push rule uses this table.' : 'No push rule uses this table yet. Open Push rules, press the size field, and choose “Size table”.'}</p>
      </>}
      {read.data && <span><Button size="sm" onClick={() => setMaking(true)}><Plus size={13} aria-hidden /> {scale ? 'New size table' : 'Make a size table'}</Button></span>}
      <NewScale open={making} known={scales.map((x) => x.label.toLowerCase())} onClose={() => setMaking(false)} onSave={(id, edits, words) => save(id, edits, words, false)} />
    </section>
  )
}

function NewScale({ open, known, onClose, onSave }: { open: boolean; /** Names of the tables that stand already: a new country goes into them. */ known: string[]; onClose: () => void; onSave: (id: string, edits: SizeEdit[], words: string) => Promise<string | null> }) {
  const [title, setTitle] = useState(''), [from, setFrom] = useState('IT'), [to, setTo] = useState('UK'), [lines, setLines] = useState(''), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null)
  useEffect(() => { if (open) { setTitle(''); setLines(''); setNo(null) } }, [open])
  const pairs = lines.split('\n').map((l) => l.split(/\s*[=;\t]\s*|\s{2,}/).map((x) => x.trim())).filter((p) => p[0])
  const wrong = pairs.find((p) => p.length !== 2 || !p[1])
  const held = busy ? 'Saving…' : !title.trim() ? 'Give the table a name' : from === to ? 'Choose two systems' : pairs.length === 0 ? 'Type the sizes first' : wrong ? `This line has no second size: ${wrong[0]}` : null
  const go = async () => {
    setBusy(true); setNo(null)
    const refused = await onSave(title.trim(), pairs.map(([value, word]) => ({ from, to, value, word })), `“${title.trim()}” is saved.`)
    setBusy(false)
    if (refused === null) onClose(); else setNo(refused)
  }
  const systems = SYSTEMS.map((x) => ({ value: x, label: name(x) }))
  return (
    <Modal open={open} onClose={onClose} busy={busy} size="md" title="New size table" subtitle="One line for each size: your size, an equal sign, the other size." footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void go()}>Save</Button></>}>
      <div className={s.form}>
        {no && <div className={s.full}><Banner tone="danger" title="This did not work">{no}</Banner></div>}
        <div className={s.full}><Field label="Name" hint={known.includes(title.trim().toLowerCase()) ? 'This table stands already. It gets a new column.' : undefined}><Input autoFocus value={title} maxLength={40} placeholder="Men: jackets and suits" onChange={(e) => setTitle(e.target.value)} /></Field></div>
        <Field label="Your sizes are"><Listbox ariaLabel="Your sizes are" width="100%" value={from} onChange={setFrom} options={systems} /></Field>
        <Field label="They become"><Listbox ariaLabel="They become" width="100%" value={to} onChange={setTo} options={systems} /></Field>
        <div className={s.full}><Field label="Sizes" hint="For another country, do the same again with the same name."><Textarea rows={7} value={lines} placeholder={'48 = 38\n50 = 40\n52 = 42'} onChange={(e) => setLines(e.target.value)} /></Field></div>
      </div>
    </Modal>
  )
}
