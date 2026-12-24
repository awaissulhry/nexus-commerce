'use client'

/** The last question before buyers see it: which country, what to repair first, what it takes the place of. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Send, Sparkles } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button, Pill, Skeleton, Textarea } from '@/design-system/primitives'
import { get } from '../_lib/api'
import { dayWords, languageName, plural } from '../_lib/words'
import { Picture } from '../_parts/Press'
import { Foot, useSend } from '../_library/windows'
import { AmazonPage } from './Preview'
import { pictureUrl, readAt, type Check, type Json, type Kind, type Module, type SendPreview, type SendView } from './model'
import type { OpenDoc } from './useDoc'
import s from './aplus.module.css'

export function SendWindow({ open, kinds, story, modules, checks, held, onWord, onRepair, onAlt, onClose, onSent }: { open: OpenDoc; kinds: readonly Kind[]; story: boolean; modules: readonly Module[]; checks: readonly Check[]; held: string | null; onWord(c: Check): void; onRepair(c: Check): void; onAlt(module: number, path: string, text: string): void; onClose(): void; onSent(): void }) {
  const doc = open.doc!, [seen, setSeen] = useState<SendPreview | null>(null), [error, setError] = useState<string | null>(null), { busy, error: wrong, run } = useSend(), key = useRef(crypto.randomUUID()), word = story ? 'Brand Story' : 'A+'
  const bad = checks.filter(c => c.tone === 'bad'), first = useRef(bad), fixed = first.current.filter(c => !bad.some(b => b.id === c.id)), points = [...first.current.filter(c => bad.some(b => b.id === c.id)), ...bad.filter(b => !first.current.some(c => c.id === b.id))]
  useEffect(() => { const stop = new AbortController(); get<SendPreview>(`${open.path}/send`, stop.signal).then(a => { if (a.data) { setSeen(a.data); setError(null) } else setError(a.error) }, () => undefined); return () => stop.abort() }, [open.path, doc.revision])
  const why = error ? 'This could not be read. Close it and try again.' : !seen || open.state === 'waits' || open.state === 'saves' ? 'Reading…' : open.state === 'failed' ? 'The last change is not saved.' : bad.length ? 'Repair the open points first.' : seen.why ?? (busy ? 'Sending…' : null)
  const press = async () => { const r = await run<SendView>('POST', `${open.path}/send`, { requestKey: key.current, revision: seen!.revision, replaces: seen!.keys }); if (r) onSent(); else key.current = crypto.randomUUID() }
  const others = seen?.others.reduce((n, o) => n + o.asins, 0) ?? 0
  return <Modal open onClose={onClose} size="xl" title={`Send to Amazon ${doc.marketName}?`} subtitle={`${doc.name} · only ${doc.host.replace(/^a/, 'A')}. The other countries stay as they are.`}
    footer={<Foot busy={busy} onClose={onClose} left={bad.length ? `Repair ${plural(bad.length, 'point')} first.` : seen?.why ?? 'Amazon checks it. That takes up to 7 working days.'}><Button variant="primary" heldReason={why} onClick={() => void press()}><Send size={15} aria-hidden />Send to Amazon</Button></Foot>}>
    {(error ?? wrong) && <p className={s.wrong} role="alert">{error ?? wrong}</p>}
    <div className={s.send}>
      <section>
        <h3>{bad.length ? 'Repair first' : 'All good'} <Pill tone={bad.length ? 'warning' : 'success'} dot>{bad.length ? `${bad.length} open` : fixed.length ? `${fixed.length} repaired` : 'Nothing to repair'}</Pill></h3>
        <ul className={s.sendChecks}>
          {points.map(c => <li key={c.id}><AlertTriangle size={16} data-tone="bad" aria-label="To repair" /><div><b>{c.title}</b><span>{c.words}</span>{c.fix?.kind === 'alt' && c.module !== null && c.path ? <AltLine open={open} modules={modules} check={c} held={held} onAlt={onAlt} /> : <div className={s.sendAlt}>{c.fix?.kind === 'word' ? <Button size="sm" variant="secondary" onClick={() => onWord(c)}>Use “{c.fix.to}”</Button> : <Button size="sm" variant="secondary" onClick={() => onRepair(c)}>{c.fix?.kind === 'products' ? 'Choose the products' : 'Open it'}</Button>}</div>}</div></li>)}
          {fixed.map(c => <li key={c.id} data-done=""><CheckCircle2 size={16} data-tone="ok" aria-label="Repaired" /><div><b>{c.title}</b><span>Repaired.</span></div></li>)}
          {!points.length && checks.filter(c => c.tone !== 'bad').map(c => <li key={c.id}><CheckCircle2 size={16} data-tone="ok" aria-label="Fine" /><div><b>{c.title}</b><span>{c.words}</span></div></li>)}
        </ul>
      </section>
      <section>
        <h3>{!seen ? 'What it replaces' : seen.replaces === null ? 'What stands there now is not known' : seen.replaces ? `It replaces the ${word} on ${plural(seen.replaces, 'ASIN')}` : `It is new on ${plural(doc.asins.length, 'ASIN')}`}</h3>
        {!seen ? <Skeleton height={300} radius={10} /> : <div className={s.sendPair}>
          <figure><figcaption><b>Now</b>{seen.now ? `${seen.now.at ? `on sale since ${dayWords(seen.now.at)} · ` : ''}${plural(seen.now.modules.length, 'module')}` : seen.replaces === null ? 'not known' : 'nothing'}</figcaption>{seen.now?.modules.length ? <div className={s.mini} data-at="now"><div className={s.miniPage} inert><AmazonPage kinds={kinds} modules={seen.now.modules} pictures={seen.now.pictures} language={doc.language} story={story} /></div></div> : <p className={s.miniNone}>{seen.replaces === null ? 'Nexus has not read this country yet. Press “Read again” in the list first.' : seen.now ? 'Nexus does not have the old page.' : `Buyers see no ${word} there today.`}</p>}</figure>
          <figure><figcaption><b>New</b>{plural(modules.length, 'module')}{seen.now?.modules.length && seen.changed.length ? ` · ${seen.changed.length} new or changed` : ''}</figcaption><div className={s.mini} data-at="new"><div className={s.miniPage} inert><AmazonPage kinds={kinds} modules={modules} pictures={open.pictures} language={doc.language} story={story} changed={seen.now?.modules.length ? seen.changed : []} /></div></div></figure>
        </div>}
        {others > 0 && <p>It also takes {plural(others, 'ASIN')} from {seen!.others.map(o => `“${o.name}”`).join(', ')}.</p>}
        <p>{seen?.now ? 'Buyers see the old one until Amazon says yes. It stays in “Versions”, so you can send it again.' : 'Buyers see it when Amazon says yes.'}</p>
      </section>
    </div>
  </Modal>
}

function AltLine({ open, modules, check, held, onAlt }: { open: OpenDoc; modules: readonly Module[]; check: Check; held: string | null; onAlt(module: number, path: string, text: string): void }) {
  const doc = open.doc!, value = useMemo(() => readAt(modules[check.module!]?.payload, check.path!) as Record<string, Json> | undefined, [modules, check.module, check.path]), url = pictureUrl(value, open.pictures), [text, setText] = useState(''), [says, setSays] = useState(''), { busy, error, run } = useSend()
  const write = async () => { const r = await run<{ text: string; english: string }>('POST', `${open.path}/alt-text`, {}); if (r) { setText(r.text); setSays(r.english) } }
  return <><div className={s.sendAlt}><span className={s.asinShot}><Picture source={{ url }} px={80} /></span><Textarea lang={doc.language} rows={2} honourRows aria-label={`Alt text in ${languageName(doc.language)}`} placeholder={`What does the picture show? Write it in ${languageName(doc.language)}.`} value={text} maxLength={100} onChange={event => { setText(event.target.value); setSays('') }} /></div>
    {says && <span className={s.sendEn}>English: {says}</span>}{error && <span className={s.wrong}>{error}</span>}
    <div className={s.sendAlt}><Button size="sm" variant="secondary" heldReason={text.trim() ? null : 'Write the text first.'} onClick={() => onAlt(check.module!, check.path!, text.trim())}>Use this text</Button><Button size="sm" variant="quiet" heldReason={held ?? (busy ? 'Writing…' : null)} onClick={() => void write()}><Sparkles size={13} aria-hidden />Write it with AI</Button></div></>
}
