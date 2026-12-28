'use client'

/** "Run now" of a rule that writes texts: first what changes, text by text; it writes only after the yes, and one press puts it back. */
import { useEffect, useState } from 'react'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Skeleton } from '@/design-system/primitives'
import styles from './look.module.css'

interface Look { look: string; market: string; language: string; overwrite: boolean; mayOverwrite: boolean; texts: number; more: boolean; held: string | null; testMode: boolean; products: Array<{ id: string; sku: string; name: string; texts: Array<{ field: string; old: string | null }> }> }
const WORDS: Record<string, string> = { title: 'Title', description: 'Text', bullets: 'Bullets', keywords: 'Search words' }
const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`
/** The words of a text, without its HTML. */
const plain = (text: string) => text.replace(/<\/(p|li|ul|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\n{2,}/g, '\n').trim()
async function post<T>(url: string, body: unknown): Promise<{ data?: T; error?: string }> {
  try { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), answer = await r.json().catch(() => null); return r.ok ? { data: answer as T } : { error: (answer as { error?: string } | null)?.error ?? 'Nexus could not do this. Try again.' } } catch { return { error: 'Nexus could not be reached. Try again.' } }
}
export interface RunAnswer { executionId: string; texts: number; products: number; failed: number }
export const undoRun = async (apiBase: string, executionId: string): Promise<{ words: string; good: boolean }> => {
  const a = await post<{ back: number; kept: unknown[] }>(`${apiBase}/api/marketing-automation/executions/${encodeURIComponent(executionId)}/undo`, {})
  return a.data ? { good: true, words: `${count(a.data.back, 'text')} put back.${a.data.kept.length ? ` ${count(a.data.kept.length, 'text')} stayed: somebody changed ${a.data.kept.length === 1 ? 'it' : 'them'} since.` : ''}` } : { good: false, words: a.error! }
}

export function LookWindow({ apiBase, rule, onClose, onRan }: { apiBase: string; rule: { id: string; name: string }; onClose(): void; onRan(answer: RunAnswer): void }) {
  const base = `${apiBase}/api/marketing-automation/rules/${encodeURIComponent(rule.id)}`, [overwrite, setOverwrite] = useState(false), [look, setLook] = useState<Look | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [turn, setTurn] = useState(0)
  useEffect(() => { let on = true; setLook(null); setError(null); void post<Look>(`${base}/look`, { overwrite }).then(a => { if (!on) return; if (a.data) setLook(a.data); else setError(a.error!) }); return () => { on = false } }, [base, overwrite, turn])
  const run = async () => { setBusy(true); setError(null); const a = await post<RunAnswer>(`${base}/run`, { look: look!.look, overwrite }); setBusy(false); if (a.data) onRan(a.data); else setError(a.error!) }
  const over = look?.products.reduce((n, p) => n + p.texts.filter(t => t.old).length, 0) ?? 0
  const held = busy ? 'The AI writes. This can take some minutes.' : error ? 'Look again first.' : !look ? 'Reading…' : look.testMode ? 'The rule is in test mode. It only shows. Switch the test mode off to write.' : look.held ?? (look.texts ? null : 'There is nothing to write.')
  return <Modal open onClose={onClose} closeHeld={busy ? 'The AI writes. This window closes when it is done.' : null} size="xl" title={look ? `This changes ${count(look.texts, 'text')} in ${count(look.products.length, 'product')}` : 'What would this change?'} subtitle={`${rule.name}${look ? ` · Amazon ${look.market}, language ${look.language.toUpperCase()}` : ''} · nothing is written yet`}
    footer={<><span className="grow">{over ? `${count(over, 'text')} that you have now ${over === 1 ? 'is' : 'are'} written over. One press puts the old words back.` : 'Only empty texts are written.'}</span><Button onClick={onClose} heldReason={busy ? 'The AI writes.' : null}>Not now</Button><Button variant="primary" heldReason={held} onClick={() => void run()}>{busy ? 'Writing…' : look?.texts ? `Yes, write ${count(look.texts, 'text')}` : 'Yes, write'}</Button></>}>
    <div className={styles.body} aria-busy={busy || (!look && !error)}>
      {error && <Banner tone="danger" title="Nothing was written." action={<Button size="sm" onClick={() => setTurn(n => n + 1)}>Look again</Button>}>{error}</Banner>}
      {look?.held && <Banner tone="warning">{look.held}</Banner>}
      {(!look || look.mayOverwrite) && <Checkbox checked={overwrite} disabled={busy} onChange={event => setOverwrite(event.target.checked)} label="Also write over texts that exist" />}
      {!look ? !error && <Skeleton height={260} radius={8} /> : !look.products.length ? <p>Every text of these products is there. There is nothing to write.</p> : <ul className={styles.list}>{look.products.map(p => <li key={p.id}><b>{p.name}</b><small>{p.sku}</small>
        <dl>{p.texts.map(t => <div key={t.field}><dt>{WORDS[t.field] ?? t.field}</dt><dd>{t.old ? <span className={styles.old}>{plain(t.old)}</span> : <i>Empty</i>}</dd><dd className={styles.next}>Nexus writes it when you say yes</dd></div>)}</dl></li>)}</ul>}
      {look?.more && <p>There are more products to do. The next run takes them.</p>}
    </div>
  </Modal>
}
