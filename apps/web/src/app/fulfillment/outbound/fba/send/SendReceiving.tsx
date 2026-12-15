'use client'

/**
 * Outbound › FBA — the send window's Receiving step (FBA v3 FW-35, board F57 FbaSendReceiving). Words and rules:
 * `sendReceivingModel.ts` (pure, tested).
 *
 *   useReconciles   GET …/shipments/:id/reconcile for the shipments that reached Amazon (reads only, no Amazon call)
 *   SendReceiving   received vs sent, a row a SKU, "Every unit arrived", and a claim card a short shipment
 *   ClaimCard       the kept proof, the text for Amazon, and three keyed writes a person presses: draft the claim, update
 *                   the draft, save the case id. The case itself is opened by the person in Seller Central.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Copy, Download, ExternalLink, FileText, Hourglass, Info } from 'lucide-react'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Field, SummaryTable } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { Button, Input, Pill } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'

import { NOTICES, writeOutcome } from '../fbaShipments'
import { cancelledShipmentWords } from '../fbaPlanNowModel'
import { useGet } from '../views/useGet'
import {
  CASE_HREF, RECEIVING_COPY, arrived, caseIdHeld, caseWords, claimPill, claimShipments, claimStale, claimTitle, evidenceWords, readClaim, readReconcile, zipNames,
  type Claim, type ReceivingNumbers, type Reconcile,
} from './sendReceivingModel'
import s from './sendReceiving.module.css'

const enc = encodeURIComponent

export interface Reconciles { reads: ReadonlyMap<string, Reconcile>; error: string | null; reload: () => void }
const NONE: ReadonlyMap<string, Reconcile> = new Map()

/** One read a shipment that arrived; again when the plan's receiving numbers moved. */
export function useReconciles(plan: FbaPlanView | null, enabled: boolean): Reconciles {
  const ids = enabled && plan ? plan.shipments.filter(arrived).map((x) => x.id).join(',') : ''
  const stamp = enabled && plan ? `${plan.id}|${plan.status}|${plan.receiving?.syncedAt ?? ''}|${plan.receiving?.received ?? 0}` : ''
  const [state, setState] = useState<{ ids: string; reads: ReadonlyMap<string, Reconcile>; error: string | null }>({ ids: '', reads: NONE, error: null })
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!ids) return
    const ctrl = new AbortController()
    Promise.all(ids.split(',').map(async (id) => {
      const res = await fetch(`${getBackendUrl()}/api/fba/inbound/shipments/${enc(id)}/reconcile`, { cache: 'no-store', signal: ctrl.signal })
      return [id, readReconcile(res.status, await res.json().catch(() => null))] as const
    }))
      .then((rows) => { if (!ctrl.signal.aborted) setState({ ids, reads: new Map(rows), error: null }) })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return
        setState((prev) => ({ ids, reads: prev.ids === ids ? prev.reads : NONE, error: e instanceof Error ? e.message : String(e) }))
      })
    return () => ctrl.abort()
  }, [ids, stamp, again])
  const reload = useCallback(() => setAgain((n) => n + 1), [])
  const mine = !!ids && state.ids === ids
  return { reads: mine ? state.reads : NONE, error: mine ? state.error : null, reload }
}

export function SendReceiving({ plan, numbers, reconciles, titles, narrow, now, heldReason }: {
  plan: FbaPlanView
  numbers: ReceivingNumbers | null
  reconciles: Reconciles
  titles: Record<string, string>
  narrow: boolean
  now: number
  heldReason: string | null
}) {
  const gone = cancelledShipmentWords(plan)
  const images = new Map(plan.lines.map((l) => [l.productId, l.imageUrl ?? null]))
  const claims = claimShipments(plan, reconciles.reads)
  const bar = (r: { sku: string; sent: number; received: number; tone: string }, words?: ReactNode) => (
    <StageBar variant="meter" size="sm" label={`${r.sku} received of sent`} max={Math.max(r.sent, r.received, 1)}
      segments={[
        { id: 'in', label: 'received', value: Math.min(r.received, r.sent), tone: r.tone === 'short' ? 'cat-1' : 'good' },
        { id: 'over', label: 'over', value: Math.max(0, r.received - r.sent), tone: 'warn' },
      ]}
      words={words} wordsText={`${r.received} of ${r.sent}`} />
  )
  return (
    <div className={s.now}>
      {reconciles.error && (
        <Banner tone="danger" title="Amazon's count could not be read" action={<Button size="sm" onClick={reconciles.reload}>Try again</Button>}>{reconciles.error}</Banner>
      )}
      {gone && <Banner tone="info" title="A shipment was cancelled at Amazon">{gone}</Banner>}
      {!numbers ? !reconciles.error && <p className={s.note} role="status">{plan.shipments.some(arrived) ? 'Reading Amazon’s count…' : 'Amazon has not counted anything yet.'}</p> : (
        <>
          <StageBar variant="meter" label="Received vs sent" title="Received vs sent" max={Math.max(numbers.sent, numbers.received, 1)}
            segments={[{ id: 'received', label: 'received', value: Math.min(numbers.received, numbers.sent), tone: 'good' }]}
            words={<><b>{numbers.bold}</b>{numbers.after}</>} wordsText={`${numbers.bold}${numbers.after}`} />
          {numbers.all && plan.status !== 'CLOSED' && <Banner tone="success" title={RECEIVING_COPY.arrivedTitle}>{RECEIVING_COPY.arrivedText}</Banner>}
          {!(numbers.all && plan.status !== 'CLOSED') && (narrow ? (
            <ul className={s.rows} aria-label="Received vs sent per SKU">
              {numbers.rows.map((r) => (
                <li key={r.id} className={s.row}>
                  <span className={s.name} title={titles[r.id] ?? r.sku}>{titles[r.id] ?? r.sku}</span>
                  {bar(r, <>{r.received} of {r.sent} · <span className={s.diff} data-tone={r.tone}>{r.diff}</span></>)}
                </li>
              ))}
            </ul>
          ) : (
            <SummaryTable
              label="Received vs sent per SKU"
              columns={['SKU', 'Sent', 'Received', 'Difference', 'Received of sent']}
              align={[undefined, 'right', 'right', 'right', 'left']}
              widths={['38%', '8%', '10%', '11%', undefined]}
              rows={numbers.rows.map((r) => ({
                id: r.id,
                cells: [
                  <IdentityCell key="p" image={images.get(r.id) ?? null} title={titles[r.id] ?? <span className="nds-cell-sku">{r.sku}</span>} sub={titles[r.id] ? <span className="nds-cell-sku">{r.sku}</span> : undefined} />,
                  r.sent, r.received, <span key="d" className={s.diff} data-tone={r.tone}>{r.diff}</span>, <span key="b">{bar(r, '')}</span>,
                ],
              }))}
            />
          ))}
          <p className={s.note}><Info size={13} aria-hidden /><span>{RECEIVING_COPY.note}</span></p>
        </>
      )}
      {claims.map((r) => (
        <ClaimCard key={r.shipment.id} reconcile={r} fc={claims.length > 1 || plan.shipments.length > 1 ? r.shipment.destinationFc || null : null} now={now} heldReason={heldReason} onChanged={reconciles.reload} />
      ))}
    </div>
  )
}

type Note = { tone: 'success' | 'info' | 'warning' | 'danger'; title?: string; text: string }

function ClaimCard({ reconcile, fc, now, heldReason, onChanged }: { reconcile: Reconcile; fc: string | null; now: number; heldReason: string | null; onChanged: () => void }) {
  const known = reconcile.claim
  // The version in the address: a claim changed elsewhere is read again.
  const read = useGet<Claim>(known ? `/api/fba/inbound/claims/${enc(known.id)}?v=${known.version}` : null, readClaim)
  const [answer, setAnswer] = useState<Claim | null>(null)
  const claim = answer && (!known || answer.version >= known.version) ? answer : read.data
  const [busy, setBusy] = useState<'draft' | 'file' | 'zip' | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [caseId, setCaseId] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const held = heldReason ?? (busy ? 'Working…' : null)

  const write = async (verb: 'draft' | 'file', url: string, body: unknown, what: string): Promise<void> => {
    setBusy(verb); setNote(null)
    const unknown = () => { if (alive.current) { const n = NOTICES.unknown(what); setNote({ tone: 'warning', title: n.title, text: n.description }) } }
    try {
      const { response, body: got, conflict } = await sendCommand(commandKeyFor(`fba-claim-${verb}:${reconcile.shipment.id}`), `${getBackendUrl()}${url}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      if (conflict) { if (alive.current) setNote({ tone: 'warning', text: commandConflictMessage(conflict, what.toLowerCase()) }); return }
      if (writeOutcome(response.status, got) === 'unknown') { unknown(); return }
      if (!alive.current) return
      try {
        const made = readClaim(response.status, (got as { claim?: unknown } | null)?.claim ?? got)
        setAnswer(made)
        if (verb === 'file') {
          const warnings = (got as { warnings?: string[] } | null)?.warnings ?? []
          setCaseId('')
          setNote(warnings.length ? { tone: 'warning', title: 'The case id is saved. Some proof is missing', text: warnings.join(' · ') } : { tone: 'success', text: 'The case id is saved.' })
        }
      } catch (e) {
        setNote({ tone: 'danger', title: DID_NOT[verb], text: e instanceof Error ? e.message : String(e) })
      }
      onChanged()
    } catch { unknown() } finally { if (alive.current) setBusy(null) }
  }
  const draft = () => void write('draft', `/api/fba/inbound/shipments/${enc(reconcile.shipment.id)}/claim`, claim ? { version: claim.version } : {}, claim ? RECEIVING_COPY.refresh : RECEIVING_COPY.draft)

  const copy = async () => {
    try { await navigator.clipboard.writeText(claim!.text); setNote({ tone: 'success', text: 'The text is copied.' }) }
    catch { setNote({ tone: 'warning', text: 'The browser did not copy it. Select the text and copy it by hand.' }) }
  }
  const zip = async () => {
    setBusy('zip'); setNote(null)
    try {
      const files = zipNames(claim!.proof)
      const JSZip = (await import('jszip')).default
      const out = new JSZip()
      out.file('text-for-amazon.txt', claim!.text)
      const failed: string[] = []
      for (const f of files) {
        try {
          const res = await fetch(f.url)
          if (!res.ok) throw new Error(String(res.status))
          out.file(f.name, await res.blob())
        } catch { failed.push(f.name) }
      }
      if (failed.length === files.length) { setNote({ tone: 'danger', text: 'No proof file could be read. Nothing was saved.' }); return }
      const href = URL.createObjectURL(await out.generateAsync({ type: 'blob' }))
      const a = document.createElement('a')
      a.href = href
      a.download = `claim-${claim!.shipmentConfirmationId}.zip`
      a.click()
      setTimeout(() => URL.revokeObjectURL(href), 60_000)
      if (failed.length) setNote({ tone: 'warning', title: `${failed.length} of ${files.length} files are not in the ZIP`, text: failed.join(', ') })
    } catch { setNote({ tone: 'danger', text: 'The ZIP could not be made. Nothing was saved.' }) } finally { if (alive.current) setBusy(null) }
  }

  if (!claim) {
    if (known) return read.error ? <Banner tone="danger" title="The claim could not be read" action={<Button size="sm" onClick={read.reload}>Try again</Button>}>{read.error}</Banner> : <p className={s.note} role="status">Reading the claim…</p>
    return (
      <section className={s.claim} aria-label="Claim">
        <div className={s.top}>
          <h4 className={s.title}><FileText size={15} aria-hidden /><span>{[fc, `${reconcile.missing.toLocaleString('en-GB')} ${reconcile.missing === 1 ? 'unit' : 'units'} short`].filter(Boolean).join(' · ')}</span></h4>
          <Button size="sm" className={s.touch} heldReason={held} onClick={draft}>{RECEIVING_COPY.draft}</Button>
        </div>
        {note && <Banner tone={note.tone} title={note.title}>{note.text}</Banner>}
      </section>
    )
  }
  const pill = claimPill(claim)
  const filed = caseWords(claim, now)
  const files = claim.proof.some((p) => p.url)
  return (
    <section className={s.claim} data-open={claim.actions.file || undefined} aria-label={claimTitle(claim, fc)}>
      <div className={s.top}>
        <h4 className={s.title}><FileText size={15} aria-hidden /><span>{claimTitle(claim, fc)}</span></h4>
        <Pill tone={pill.tone}>{pill.words}</Pill>
      </div>
      {note && <Banner tone={note.tone} title={note.title}>{note.text}</Banner>}
      {claimStale(claim, reconcile.missing) && (
        <Banner tone="info" action={<Button size="sm" heldReason={held} onClick={draft}>{RECEIVING_COPY.refresh}</Button>}>
          {claim.unitsMissing !== reconcile.missing ? `Amazon's count moved: ${reconcile.missing.toLocaleString('en-GB')} short now.` : 'The proof is complete now.'}
        </Banner>
      )}
      <h5 className={s.sub}>Kept proof</h5>
      <ul className={s.proof}>
        {claim.evidence.map((e) => {
          const w = evidenceWords(e.words)
          return (
            <li key={e.key} data-ok={e.ok || undefined}>
              {e.ok ? <CircleCheck size={14} aria-label="Kept" /> : e.key === 'RECEIVING_CLOSED' ? <Hourglass size={14} aria-label="Waiting" /> : <CircleAlert size={14} aria-label="Missing" />}
              <span><b>{w.bold}</b>{w.rest}</span>
            </li>
          )
        })}
      </ul>
      <h5 className={s.sub}>Text for Amazon</h5>
      <p className={s.text}>{claim.text}</p>
      <div className={s.actions}>
        <Button size="sm" className={s.touch} heldReason={busy === 'zip' ? 'Making the ZIP…' : files ? null : 'No proof file is kept yet'} onClick={() => void zip()}><Download size={13} aria-hidden /> {RECEIVING_COPY.zip}</Button>
        <Button size="sm" className={s.touch} onClick={() => void copy()}><Copy size={13} aria-hidden /> {RECEIVING_COPY.copy}</Button>
        <Button size="sm" className={s.touch} asChild><a href={CASE_HREF} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} aria-hidden /> {RECEIVING_COPY.openCase}</a></Button>
      </div>
      {filed && <p className={s.case}>{filed}</p>}
      {claim.actions.file && (
        <form className={s.file} onSubmit={(e) => { e.preventDefault(); if (!held && !caseIdHeld(caseId)) void write('file', `/api/fba/inbound/claims/${enc(claim.id)}/file`, { version: claim.version, caseId: caseId.trim() }, RECEIVING_COPY.saveCase) }}>
          <Field label={RECEIVING_COPY.caseId}><Input size="sm" value={caseId} autoComplete="off" spellCheck={false} onChange={(e) => setCaseId(e.target.value)} /></Field>
          <Button size="sm" type="submit" className={s.touch} heldReason={held ?? caseIdHeld(caseId)}>{RECEIVING_COPY.saveCase}</Button>
        </form>
      )}
    </section>
  )
}
const DID_NOT = { draft: 'The claim was not drafted', file: 'The case id was not saved' } as const
