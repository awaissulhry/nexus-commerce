'use client'

/**
 * "Paper for the buyer": how to wear and wash protective clothing. One file or link for each language, for the whole business. It
 * must open for everybody, because Amazon takes it from there; so the server tries every link before it saves it.
 */
import { useState } from 'react'
import { ExternalLink, Trash2, Upload } from 'lucide-react'
import { Card, Field, FileRow } from '@/design-system/components'
import { Button, Input, Pill, Select } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { failureWords, UNREACHABLE } from '../../insights/_lib/api'
import { send } from '../../products/_tabs/api'
import type { useSay } from '../../products/_tabs/useUndoBar'
import { KINDS, type BuyerPapers } from './papersModel'
import s from './listings.module.css'

type Draft = { language: string; url: string; file: File | null }
function pick(onFile: (file: File) => void) { const field = document.createElement('input'); field.type = 'file'; field.accept = 'application/pdf,image/jpeg,image/png'; field.onchange = () => { const f = field.files?.[0]; if (f) onFile(f) }; field.click() }

export function BuyerPaper({ buyer, held, narrow, say, start, onKind, onChanged }: {
  buyer: BuyerPapers; held: string | null; narrow: boolean; say: ReturnType<typeof useSay>
  /** The file somebody took with "Add a paper", before the kind was chosen. */
  start: File | null; /** Set: opened by "Add a paper", so the kind can still be another one. */ onKind?: (kind: string) => void; onChanged: () => void
}) {
  const first = buyer.papers.find((p) => p.needed && !p.url)?.code ?? buyer.papers.find((p) => !p.url)?.code ?? 'IT', size = narrow ? 'md' as const : 'sm' as const
  const [draft, setDraft] = useState<Draft | null>(onKind || start ? { language: first, url: '', file: start } : null), [busy, setBusy] = useState<string | null>(null), [note, setNote] = useState<string | null>(null)
  const shown = buyer.papers.filter((p) => p.needed || p.url), paperOf = (code: string) => buyer.papers.find((p) => p.code === code)
  const write = async (language: string, url: string | null): Promise<void> => {
    const was = paperOf(language)?.url ?? null, name = paperOf(language)?.name ?? language, a = await send<{ undo: unknown }>('/products-tabs/papers/buyer', { language, url, was })
    setBusy(null)
    if (a.data === null) { setNote(a.error); return }
    const { undo } = a.data
    setDraft(null); setNote(null); onChanged()
    say.done(url ? `The ${name} paper for the buyer is saved, for all products. Amazon gets it with the next Publish.` : `The ${name} paper for the buyer is taken away.`, async () => { const b = await send('/products-tabs/papers/buyer/undo', { undo, was: url }); onChanged(); return b.error })
  }
  const save = async () => {
    if (!draft) return
    setNote(null)
    if (!draft.file) { setBusy('Nexus tries the link…'); return write(draft.language, draft.url.trim()) }
    setBusy('Nexus puts the file up…')
    try {
      const data = new FormData(); data.append('file', draft.file)
      const res = await fetch(`${getBackendUrl()}/api/products-tabs/papers/buyer/file`, { method: 'POST', body: data }), answer = (await res.json().catch(() => null)) as { url?: string } | null
      if (!res.ok || !answer?.url) { setBusy(null); setNote(failureWords(res.status, answer)); return }
      await write(draft.language, answer.url)
    } catch { setBusy(null); setNote(UNREACHABLE) }
  }
  const stop = !draft ? null : draft.file || /^https:\/\/\S+\.\S+/i.test(draft.url.trim()) ? (draft.url.trim() && draft.url.trim() === paperOf(draft.language)?.url ? 'Nothing changed.' : null) : 'Take the file, or put in a link that begins with https://.'
  return (
    <Card header="Paper for the buyer" description="How to wear it and wash it, and what it protects. One for each language, for all your products" headingLevel={3} padded={false}>
      {shown.map((p) => (
        <div className={s.all} key={p.code}>
          <span><b>{p.name}</b><small>{p.url ? <Button asChild variant="link" inline><a href={p.url} target="_blank" rel="noreferrer">Open <ExternalLink size={12} aria-hidden /></a></Button> : p.needed ? 'you sell to people who read it' : ''}</small></span>
          <span className={s.buyerDo}>
            {!p.url && <Pill tone="danger" dot size="sm">Missing</Pill>}
            <Button size={size} touch={narrow} heldReason={held ?? busy} aria-label={`${p.url ? 'Replace' : 'Put in'}: ${p.name}`} onClick={() => { setNote(null); setDraft({ language: p.code, url: '', file: null }) }}>{p.url ? 'Replace' : 'Put in'}</Button>
            {p.url && <Button size={size} touch={narrow} variant="quiet" heldReason={held ?? busy} aria-label={`Take away: ${p.name}`} onClick={() => { setBusy('Saving…'); void write(p.code, null) }}><Trash2 size={14} aria-hidden /></Button>}
          </span>
        </div>
      ))}
      <div className={s.buyerForm}>
        {!draft ? <Button size={size} touch={narrow} heldReason={held ?? busy} onClick={() => setDraft({ language: first, url: '', file: null })}><Upload size={13} aria-hidden /> Another language</Button> : (
          <div className={s.form}>
            {onKind && <Field label="Kind"><Select size={size} touch={narrow} value="MANUAL" onChange={(e) => onKind(e.target.value)}>{KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></Field>}
            <Field label="Language"><Select size={size} touch={narrow} value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })}>{buyer.papers.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</Select></Field>
            <div className={s.span}>{draft.file ? <FileRow name={draft.file.name} size={draft.file.size} onReplace={() => pick((f) => setDraft({ ...draft, file: f }))} onRemove={() => setDraft({ ...draft, file: null })} />
              : <Button touch={narrow} heldReason={held ?? busy ?? buyer.noFiles} onClick={() => pick((f) => setDraft({ ...draft, file: f, url: '' }))}><Upload size={14} aria-hidden /> Take the file</Button>}</div>
            {draft.file && buyer.noFiles && <p className={`${s.note} ${s.span}`}>{buyer.noFiles}</p>}
            {!draft.file && <div className={s.span}><Field label="Or a link" hint="It must open for everybody: Amazon takes the paper from there."><Input size={size} touch={narrow} type="url" inputMode="url" placeholder="https://" value={draft.url} maxLength={1000} onChange={(e) => setDraft({ ...draft, url: e.target.value })} /></Field></div>}
            {note && <p className={`${s.note} ${s.span}`} role="alert">{note}</p>}
            <div className={`${s.btns} ${s.span}`}><Button touch={narrow} variant="primary" heldReason={held ?? busy ?? (draft.file ? buyer.noFiles : null) ?? stop} onClick={() => void save()}>Save for all products</Button>{!onKind && <Button touch={narrow} variant="quiet" onClick={() => { setDraft(null); setNote(null) }}>Not now</Button>}</div>
          </div>
        )}
        {!draft && note && <p className={s.note} role="alert">{note}</p>}
      </div>
    </Card>
  )
}
