'use client'

/** Upload: files, a ZIP with its folders, or a web address. Four at a time; a file that fails can be sent again alone. */
import { useCallback, useRef, useState } from 'react'
import { Link2, RotateCcw } from 'lucide-react'
import { Field, FileDropzone, Listbox, Modal, ProgressBar, useNarrow } from '@/design-system/components'
import { Button, Input, Pill } from '@/design-system/primitives'
import { query, send, upload } from '../_lib/api'
import { plural, sizeWords } from '../_lib/words'
import type { Folder } from './model'
import s from './library.module.css'

interface Row { key: number; file: File | null; name: string; size: number | null; part: number; state: 'waits' | 'sends' | 'done' | 'same' | 'failed'; words: string | null }
const AT_ONCE = 4
export function UploadWindow({ folders, folder: first, onClose, onDone }: { folders: Array<Folder & { depth: number }>; folder: string; onClose(): void; onDone(): void }) {
  const [folder, setFolder] = useState(first), [rows, setRows] = useState<Row[]>([]), [address, setAddress] = useState(''), narrow = useNarrow(), next = useRef(1), running = useRef(0), waits = useRef<Array<{ row: Row; folder: string }>>([])
  const put = useCallback((key: number, change: Partial<Row>) => setRows(all => all.map(r => (r.key === key ? { ...r, ...change } : r))), [])
  const pump = useCallback(() => {
    while (running.current < AT_ONCE && waits.current.length) {
      const { row, folder: into } = waits.current.shift()!; running.current++; put(row.key, { state: 'sends', part: 0, words: null })
      const zip = /\.zip$/i.test(row.name), path = query(zip ? '/library/upload-zip' : '/library/upload', { folderId: into })
      void upload<{ state?: 'NEW' | 'SAME'; notes?: string[]; added?: number; same?: number; failed?: Array<{ name: string; reason: string }> }>(path, row.file!, part => put(row.key, { part })).then(a => {
        running.current--
        if (a.error !== null) put(row.key, { state: 'failed', words: a.error })
        else if (zip) put(row.key, { state: 'done', words: [`${plural(a.data.added ?? 0, 'file')} added`, a.data.same ? `${a.data.same} were here already` : '', a.data.failed?.length ? `${a.data.failed.length} not taken: ${a.data.failed.slice(0, 3).map(f => `${f.name} (${f.reason})`).join('; ')}` : ''].filter(Boolean).join(' · ') })
        else put(row.key, { state: a.data.state === 'SAME' ? 'same' : 'done', words: a.data.state === 'SAME' ? 'It was in the library already.' : a.data.notes?.join(' ') || null })
        onDone(); pump()
      })
    }
  }, [put, onDone])
  const add = (files: File[]) => { const made = files.map((file): Row => ({ key: next.current++, file, name: file.name, size: file.size, part: 0, state: 'waits', words: null })); setRows(all => [...all, ...made]); waits.current.push(...made.map(row => ({ row, folder }))); pump() }
  const again = (row: Row) => { put(row.key, { state: 'waits' }); waits.current.push({ row, folder }); pump() }
  const take = async () => { const from = address.trim(); if (!from) return; const key = next.current++; setRows(all => [...all, { key, file: null, name: from, size: null, part: 0, state: 'sends', words: null }]); setAddress(''); const a = await send<{ state: 'NEW' | 'SAME'; name: string }>('POST', '/library/upload-address', { address: from, folderId: folder || null }); if (a.error !== null) put(key, { state: 'failed', words: a.error }); else { put(key, { state: a.data.state === 'SAME' ? 'same' : 'done', name: a.data.name, words: a.data.state === 'SAME' ? 'It was in the library already.' : null }); onDone() } }
  const open = rows.filter(r => r.state === 'waits' || r.state === 'sends').length, ready = rows.filter(r => r.state === 'done' || r.state === 'same').length, bad = rows.filter(r => r.state === 'failed').length
  return <Modal open onClose={onClose} size="lg" title="Upload" subtitle="Photos, videos, PDF, or a ZIP with folders." footer={<><span className={s.footLeft} role="status">{rows.length ? [open ? `${open} on the way. You may close this window.` : '', ready ? `${ready} ready` : '', bad ? `${bad} failed` : ''].filter(Boolean).join(' · ') : ''}</span><Button variant={ready && !open ? 'primary' : 'secondary'} touch={narrow} onClick={onClose}>{ready && !open ? 'Done' : 'Close'}</Button></>}>
    <div className={s.form}>
      <Field label="Into the folder"><Listbox width="100%" ariaLabel="Into the folder" value={folder} onChange={setFolder} options={[{ value: '', label: 'In no folder' }, ...folders.map(f => ({ value: f.id, label: `${'   '.repeat(f.depth)}${f.name}` }))]} /></Field>
      <FileDropzone multiple onFiles={add} hint="Drop files here, or choose them. Up to 200 MB for each file, 500 MB for a ZIP." />
      <form className={s.address} onSubmit={event => { event.preventDefault(); void take() }}><Input aria-label="Web address of a file" placeholder="Or paste the web address of a file: https://…" leadingIcon={<Link2 size={14} aria-hidden />} value={address} onChange={e => setAddress(e.target.value)} /><Button type="submit" variant="secondary" heldReason={address.trim() ? null : 'Paste an address first.'}>Take it</Button></form>
      {rows.length > 0 && <ul className={s.uploads}>{rows.map(r => <li key={r.key}><div><b title={r.name}>{r.name}</b><small>{r.words ?? (r.size === null ? '' : sizeWords(r.size))}</small></div>
        {r.state === 'sends' ? <span className={s.uploadBar}><ProgressBar value={Math.round(r.part * 100)} aria-label={`${r.name}: ${Math.round(r.part * 100)} %`} /></span> : r.state === 'failed' ? <><Pill tone="danger" dot>Failed</Pill>{r.file && <Button size="xs" variant="secondary" onClick={() => again(r)}><RotateCcw size={12} aria-hidden />Try again</Button>}</> : <Pill tone={r.state === 'waits' ? 'neutral' : r.state === 'same' ? 'info' : 'success'} dot>{r.state === 'waits' ? 'Waits' : r.state === 'same' ? 'Here already' : 'Ready'}</Pill>}</li>)}</ul>}
    </div>
  </Modal>
}
