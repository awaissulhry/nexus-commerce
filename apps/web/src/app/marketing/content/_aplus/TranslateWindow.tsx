'use client'

/** "Translate and copy": the texts of one country in the language of another, side by side. A person reads them; only then it is a draft. */
import { useEffect, useState } from 'react'
import { Languages } from 'lucide-react'
import { Banner, Modal, ProgressBar } from '@/design-system/components'
import { Button, Skeleton, Textarea } from '@/design-system/primitives'
import { send } from '../_lib/api'
import { languageName, plural } from '../_lib/words'
import { Foot, useSend } from '../_library/windows'
import type { AplusKind, CopyText, DocView } from './model'
import s from './aplus.module.css'

export function TranslateWindow({ kind, from, name, market, marketName, into, onClose, onKept }: { kind: AplusKind; from: string; name: string; market: string; marketName: string; into: { id: string; revision: number } | null; onClose(): void; onKept(doc: DocView): void }) {
  const path = `${kind === 'aplus' ? '/aplus' : '/story'}/docs/${encodeURIComponent(from)}`, [read, setRead] = useState<{ from: string; to: string; texts: CopyText[] } | null>(null), [error, setError] = useState<string | null>(null), [texts, setTexts] = useState<string[]>([]), [turn, setTurn] = useState(0), { busy, error: wrong, run } = useSend()
  useEffect(() => { let on = true; setError(null); void send<{ from: string; to: string; texts: CopyText[] }>('POST', `${path}/translate`, { market }).then(a => { if (!on) return; if (a.data) { setRead(a.data); setTexts(a.data.texts.map(t => t.text)) } else setError(a.error) }); return () => { on = false } }, [path, market, turn])
  const long = read?.texts.filter((t, i) => (texts[i]?.length ?? 0) > t.max).length ?? 0, empty = texts.filter(t => !t.trim()).length
  const keep = async () => { const r = await run<DocView>('POST', `${path}/copy`, { market, ...(into ? { into } : {}), texts: read!.texts.map((t, i) => ({ module: t.module, path: t.path, text: texts[i], ...(t.english && texts[i] === t.text ? { english: t.english } : {}) })) }); if (r) onKept(r) }
  const why = busy ? 'Saving…' : !read ? 'Translating…' : long ? `${plural(long, 'text')} too long. Make ${long === 1 ? 'it' : 'them'} shorter.` : null, english = read && read.to !== 'en'
  return <Modal open onClose={onClose} size="xxl" title={`A draft for ${marketName}`} subtitle={name} footer={<Foot busy={busy} onClose={onClose} left={read ? `${plural(read.texts.length, 'text')}${empty ? ` · ${empty} empty` : ''}. Nothing goes to Amazon yet.` : null}><Button variant="primary" heldReason={error ? 'There is no translation.' : why} onClick={() => void keep()}>Keep as draft</Button></Foot>}>
    {into && read && <div className={s.bannerLine}><Banner tone="info">These texts take the place of the draft’s modules. The draft of now stays in “Versions”.</Banner></div>}
    {(error ?? wrong) && <Banner tone="danger" title="The translation did not work." action={error ? <Button size="sm" onClick={() => setTurn(n => n + 1)}>Try again</Button> : undefined}>{error ?? wrong}</Banner>}
    {!read ? !error && <div className={s.form}><p className={s.muted}><Languages size={14} aria-hidden /> Translating to {marketName}. This takes some seconds.</p><ProgressBar indeterminate ariaLabel="Translating" /><Skeleton height={300} radius={8} /></div>
      : <ul className={s.pairs}><li className={s.pairHead}><b>{languageName(read.from)}</b><b>{languageName(read.to)}</b>{english && <b>In English</b>}</li>{read.texts.map((t, i) => <li key={`${t.module}:${t.path}`} data-three={english || undefined}><span lang={read.from}>{t.kind === 'alt' && <small>Alt text: </small>}{t.from}</span><Textarea lang={read.to} rows={Math.min(8, Math.max(1, Math.ceil((texts[i] ?? '').length / 46)))} honourRows aria-label={`${languageName(read.to)}: ${t.from.slice(0, 60)}`} limit={t.max} value={texts[i] ?? ''} onChange={event => setTexts(all => all.map((x, n) => (n === i ? event.target.value : x)))} />{english && <span lang="en" className={s.muted}>{texts[i] === t.text ? t.english : t.english ? `${t.english} (before your change)` : ''}</span>}</li>)}</ul>}
  </Modal>
}
