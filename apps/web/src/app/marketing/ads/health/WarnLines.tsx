'use client'

/** "When to warn me": the limits of the alerts, each with its switch and its number. The window of Alerts & health and the page Ads settings both draw it. */
import { useState } from 'react'
import type { AdsTodayLimit, AdsTodayTrouble } from '@nexus/shared/ads-today'
import { Banner } from '@/design-system/components'
import { Button, Input, Skeleton, Toggle } from '@/design-system/primitives'
import { count } from '../campaigns/_manager/format'
import { post } from '../campaigns/_manager/send'
import { NotDone } from '../_parts/NotDone'
import { serverWords } from '../_shared/serverWords'
import { limitOf, limitText, LIMITS, TROUBLE } from './alert'
import '../_today/today.css'

/** What is changed and not saved yet, and the save. `held`: why it cannot be saved now. */
export function useWarn(limits: readonly AdsTodayLimit[] | null, onSaved: () => void) {
  const [text, setText] = useState<Record<string, string>>({}), [on, setOn] = useState<Record<string, boolean>>({}), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), was = (t: AdsTodayTrouble) => limits?.find((l) => l.trouble === t)
  const rows = LIMITS.map((l) => { const w = was(l.trouble), box = l.say.includes('n'), t = text[l.trouble] ?? limitText(l, w?.n ?? null), n = box ? limitOf(l, t) : null; return { l, box, t, on: on[l.trouble] ?? w?.on ?? true, bad: box && n === null, n, changed: !!w && ((on[l.trouble] !== undefined && on[l.trouble] !== w.on) || (box && n !== w.n)) } }), changed = rows.filter((r) => r.changed), bad = rows.some((r) => r.bad && r.on)
  const reset = () => { setText({}); setOn({}); setNo(null) }
  const save = async () => {
    setBusy(true); setNo(null)
    try { const { status, body } = await post({ method: 'PUT', path: '/api/advertising/today/limits', body: { limits: changed.map((r) => ({ trouble: r.l.trouble, on: r.on, n: r.bad ? was(r.l.trouble)?.n ?? null : r.n })) } }); if (status < 300) { reset(); onSaved() } else setNo(serverWords((body as { error?: string }).error, { status })) } catch { setNo('No answer from Nexus') } finally { setBusy(false) }
  }
  return { rows, changed, busy, no, save, reset, held: bad ? 'One number is not right yet' : changed.length ? null : 'Nothing is changed', put: (t: AdsTodayTrouble, v: string) => setText((x) => ({ ...x, [t]: v })), flip: (t: AdsTodayTrouble, v: boolean) => setOn((x) => ({ ...x, [t]: v })) }
}

const GROUPS = ['Money', 'Products', 'eBay', 'Nexus'] as const
/** `shop`: only what can happen there. */
export function WarnLines({ w, limits, error, held, shop, onRetry }: { w: ReturnType<typeof useWarn>; limits: readonly AdsTodayLimit[] | null; error: string | null; held: string | null; shop?: 'amazon' | 'ebay' | null; onRetry: () => void }) {
  const groups = GROUPS.filter((g) => (shop === 'ebay' ? g !== 'Products' : shop === 'amazon' ? g !== 'eBay' : true))
  return <>
    {w.no && <NotDone title="Not saved" words={w.no} />}
    {error && !limits ? <Banner tone="danger" title="Your limits could not be read" action={<Button size="sm" onClick={onRetry}>Try again</Button>}>{error}</Banner> : !limits ? <Skeleton height={320} /> : groups.map((g) => <section key={g}><h4 className="ads-h">{g}</h4><ul className="ads-t-short words ads-t-cols2">{w.rows.filter((r) => r.l.group === g).map(({ l, box, t, on: is, bad: wrong }) => <li key={l.trouble}>
      <Toggle checked={is} disabled={!!held} onChange={() => w.flip(l.trouble, !is)} aria-label={TROUBLE[l.trouble]} />
      <span className="nm"><b>{TROUBLE[l.trouble]}</b><span className="ads-t-say">{l.say.map((x, i) => (x === 'n' ? <span key={i} className="ads-t-inl"><Input size="xs" inputMode="decimal" maxLength={Math.max(4, String(l.max).length)} disabled={!is || !!held} aria-label={`${TROUBLE[l.trouble]}: the limit`} aria-invalid={(wrong && is) || undefined} title={wrong ? `From ${l.min} to ${count(l.max)}` : undefined} value={t} prefix={l.unit?.before} suffix={l.unit?.after} onChange={(e) => w.put(l.trouble, e.target.value)} /></span> : <span key={i}>{x} </span>))}</span>{box && wrong && is && <em className="ads-t-bad">A number from {l.min} to {count(l.max)}</em>}</span></li>)}</ul></section>)}
  </>
}
