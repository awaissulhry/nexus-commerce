'use client'

/**
 * What lies in the recycle bin, one line per kind: how much, how old, the page that shows it, and "Delete for good".
 *
 * Nothing goes by itself. Delete for good first names what goes and what stays (`dryRun`); the press then sends exactly
 * the named ids. The rules live on the server (services/recycle-bin/recycle-bin.service.ts).
 */
import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import { getBackendUrl } from '@/lib/backend-url'
import { ageWords, askTitle, daysOf, doneWords, things, type BinEntity, type BinKind, type BinPurgePlan } from './recycleBinModel'
import css from './recycleBin.module.css'

async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`${getBackendUrl()}/api/admin/recycle-bin/${path}`, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { cache: 'no-store' })
  const answer = await response.json().catch(() => null) as (T & { error?: string; message?: string }) | null
  if (!response.ok || !answer) throw new Error(answer?.message ?? answer?.error ?? `The server answered ${response.status}.`)
  return answer
}
const wordsOf = (error: unknown) => error instanceof Error ? error.message : 'It did not work.'

export default function RecycleBinClient() {
  const [kinds, setKinds] = useState<BinEntity[] | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [days, setDays] = useState<Partial<Record<BinKind, string>>>({})
  const [busy, setBusy] = useState<BinKind | null>(null)
  const [plan, setPlan] = useState<BinPurgePlan | null>(null)

  const read = useCallback(async () => {
    setReading(true)
    try { setKinds((await call<{ entities: BinEntity[] }>('summary')).entities); setError(null) } catch (e) { setError(wordsOf(e)) } finally { setReading(false) }
  }, [])
  useEffect(() => { void read() }, [read])

  const look = async (kind: BinKind, olderThanDays: number) => {
    setBusy(kind); setError(null); setDone(null)
    try { setPlan(await call<BinPurgePlan>('purge', { entity: kind, olderThanDays, dryRun: true })) } catch (e) { setError(wordsOf(e)) } finally { setBusy(null) }
  }
  const deleteForGood = async () => {
    if (!plan) return
    setBusy(plan.kind)
    try {
      const answer = await call<{ purged: number; stays: unknown[] }>('purge', { entity: plan.kind, ids: plan.goes.map((g) => g.id) })
      setDone(doneWords(plan.kind, answer.purged, answer.stays.length))
      void read()
    } catch (e) { setError(wordsOf(e)) } finally { setBusy(null); setPlan(null) }
  }

  return (
    <div className={css.page}>
      <Banner tone="info" title="Nothing goes away by itself" action={<Button size="sm" onClick={() => void read()} disabled={reading}><RefreshCw size={13} aria-hidden />Refresh</Button>}>
        All stays here until somebody presses “Delete for good”. Open a bin to bring something back.
      </Banner>
      {error && <Banner tone="danger" title="That did not work">{error}</Banner>}
      {done && <Banner tone="success" onDismiss={() => setDone(null)}>{done}</Banner>}
      {!kinds && !error && [0, 1, 2, 3, 4].map((n) => <Skeleton key={n} height={34} />)}
      {kinds && (
        <SummaryTable
          label="What is in the recycle bin" density="roomy" stackOnPhone
          columns={['What', 'In the bin', 'Oldest deleted', 'See and bring back', 'Delete for good, older than']}
          align={['left', 'right', 'left', 'left', 'right']} widths={['22%', '13%', '17%', '18%', undefined]}
          rows={kinds.map((kind) => {
            const typed = days[kind.key] ?? '30'
            const n = daysOf(typed)
            return { id: kind.key, cells: [
              <b key="l">{kind.label}</b>,
              kind.count.toLocaleString('en-GB'),
              ageWords(kind.oldestDeletedAt) || <span key="a" className={css.muted}>Empty</span>,
              <Button key="o" asChild variant="link" inline className={css.open}><Link href={kind.href}>Open the bin</Link></Button>,
              <span key="d" className={css.days}>
                <span className={css.daysField}><Input size="sm" inputMode="numeric" suffix="days" value={typed} onChange={(e) => setDays((all) => ({ ...all, [kind.key]: e.target.value }))} aria-label={`${kind.label}: older than how many days`} aria-invalid={n === null || undefined} /></span>
                <Button size="sm" variant="danger-outline" onClick={() => void look(kind.key, n!)} heldReason={kind.count === 0 ? 'This bin is empty.' : n === null ? 'Type a whole number of days.' : busy ? 'One moment.' : null}>
                  <Trash2 size={13} aria-hidden />Delete for good…
                </Button>
              </span>,
            ] }
          })}
        />
      )}

      {plan && (
        <Modal
          open onClose={() => setPlan(null)} size="lg" sheet initialFocus="dialog" title={askTitle(plan)} closeHeld={busy ? 'Deleting now.' : null}
          subtitle={plan.goes.length > 0 ? 'After this, nobody can bring back what goes. There is no Undo.' : undefined}
          footer={<>
            <Button onClick={() => setPlan(null)} disabled={!!busy}>{plan.goes.length > 0 ? 'Cancel' : 'Close'}</Button>
            {plan.goes.length > 0 && <Button variant="danger" onClick={() => void deleteForGood()} disabled={!!busy} aria-busy={!!busy || undefined}><Trash2 size={14} aria-hidden />{busy ? 'Deleting' : `Delete ${plan.goes.length} for good`}</Button>}
          </>}
        >
          <div className={css.body}>
            {plan.goes.length > 0 && <>
              <h3>This goes</h3>
              <ul className={css.list}>{plan.goes.map((g) => <li key={g.id}><b>{g.label}</b><span className={css.muted}>{[g.detail, `deleted ${ageWords(g.deletedAt)}`].filter(Boolean).join(' · ')}</span></li>)}</ul>
              {plan.kind === 'product' && <p className={css.muted}>Photos and stock history go too. Your old orders stay: they keep the SKU and the price.</p>}
            </>}
            {plan.stays.length > 0 && <>
              <h3>This stays</h3>
              <ul className={css.list}>{plan.stays.map((s) => <li key={s.id}><b>{s.label}</b><span className={css.muted}>{s.reason}</span></li>)}</ul>
            </>}
            {plan.goes.length === 0 && plan.stays.length === 0 && <p>Nothing in this bin is that old.</p>}
            {plan.more && <p className={css.muted}>There are more. These are the oldest {plan.goes.length + plan.stays.length}; {things(plan.kind, plan.goes.length)} go now.</p>}
          </div>
        </Modal>
      )}
    </div>
  )
}
