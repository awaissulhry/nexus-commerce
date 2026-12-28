'use client'

/**
 * ISR v2 IN-6 — the window's Problems tab (boards I14 WindowProblems, I14P phone): one list of the shipment's own and
 * its lines' problems, each a card (reason, status pill, product, "2 short · €85.00 at stake · who · when", the note)
 * with Acknowledge · Resolve… · Waive… · Dispute…. A status change sends the status shown (409 STATUS_CHANGED: the
 * server's sentence + Load the new numbers, nothing written). Add a problem asks Short or Over and a plain number (B4).
 * Beside it: the discrepancy report (PDF), "Write to the supplier" (the messages of the order; that mail cannot carry the
 * PDF) and All problems (the Problems page).
 */
import { useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Download, Mail, Plus } from 'lucide-react'
import { Card, EmptyState, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Pill, SegmentedControl, Select, Textarea } from '@/design-system/primitives'
import { useMayOpen } from '@/lib/auth/use-may-open'
import Link from '@/lib/workspaces/Link'
import { Hidden, withLock } from '../../../_shared/hidden/Hidden'
import { centsWords } from '../../_lib/money'
import { MAIL_WITHOUT_PDF, supplierMail } from '../_problems/reportModel'
import { Product } from './linesTab'
import {
  MOVE_WORDS, PROBLEM_REASONS, addProblemBody, emptyDraft, lineOptionWords, problemActions, problemsOf, problemsSummary,
  sideOf, sideWords, statusBody, storedAsWords, suggestedCost,
  type AddProblemDraft, type ProblemMove, type ProblemReason, type ProblemView, type WindowProblem,
} from './problemsModel'
import { createAttempt, type CreateAttempt } from '../_create/createModel'
import { newTapKey } from '../_receive/receiveModel'
import type { WindowSend } from './windowWrite'
import type { WindowShipment } from './windowModel'
import s from './window.module.css'

export interface ProblemsTabProps {
  shipment: WindowShipment & { discrepancies?: WindowProblem[] }
  reportHref: string
  /** The Problems page. */
  allHref: string
  /** Why changes are held (no permission, working…). */
  held: string | null
  send: WindowSend
  /** The signed-in person: their own problems read "You". */
  meId?: string | null
}

export function ProblemsTab({ shipment, reportHref, allHref, held, send, meId }: ProblemsTabProps) {
  const narrow = useNarrow()
  const mail = supplierMail(shipment, useMayOpen())
  const rows = problemsOf(shipment, Date.now(), meId)
  const sum = problemsSummary(shipment)
  const [adding, setAdding] = useState(false)
  const [move, setMove] = useState<{ row: ProblemView; to: ProblemMove } | null>(null)

  const act = (row: ProblemView, to: ProblemMove, note = '') => send({
    method: 'PATCH', path: `/fulfillment/inbound/discrepancies/${encodeURIComponent(row.id)}`, body: statusBody(row.status, to, note),
    done: () => ({ tone: 'success', title: `${row.reason}: ${MOVE_WORDS[to].done.toLowerCase()}`, desc: row.line ? `${row.line.sku} · the Problems page and the PDF show it.` : 'The Problems page and the PDF show it.' }),
    failTitle: 'The problem was not changed',
  })

  const addButton = (
    <Button size={narrow ? 'md' : 'sm'} touch={narrow} className={narrow ? s.wide : undefined} onClick={() => setAdding(true)} heldReason={held}>
      <Plus size={14} aria-hidden /> Add a problem
    </Button>
  )

  return (
    <div className={s.stack}>
      <div className={s.problemsHead}>
        <span className={s.problemsSum}>
          <Pill tone={sum.open ? 'warning' : 'neutral'} dot size="sm">{sum.open} open</Pill>
          <span><b>{Number.isNaN(sum.atStakeCents) ? <Hidden /> : centsWords(sum.atStakeCents, 'EUR')}</b> at stake</span>
          {!narrow && !Number.isNaN(sum.atStakeCents) && <span className={s.muted}>· {sum.unpriced} unpriced</span>}
        </span>
        {!narrow && (
          <span className={s.problemsTools}>
            {addButton}
            <Button size="sm" asChild><a href={reportHref} download><Download size={14} aria-hidden /> Discrepancy report (PDF)</a></Button>
            {mail.href
              ? <Button size="sm" asChild><Link href={mail.href} title={MAIL_WITHOUT_PDF}><Mail size={14} aria-hidden /> Write to the supplier</Link></Button>
              : <Button size="sm" heldReason={mail.held}><Mail size={14} aria-hidden /> Write to the supplier</Button>}
            <Button size="sm" variant="link" inline asChild><Link href={allHref}>All problems <ArrowRight size={14} aria-hidden /></Link></Button>
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="No problems on this shipment"
          description="A short, damaged or wrong delivery goes here: it counts for the supplier claim and the PDF." action={narrow ? undefined : addButton} />
      ) : (
        <div className={narrow ? s.cards : s.problemGrid}>
          {rows.map((row) => <ProblemCard key={row.id} row={row} held={held} touch={narrow} onAct={act} onAsk={(to) => setMove({ row, to })} />)}
        </div>
      )}
      {narrow ? addButton : (
        <p className={s.note}>
          Ship-level and line problems are in one list. A status change checks the status you saw: if the problem moved meanwhile,
          nothing is written and the new status is shown.
        </p>
      )}
      {adding && <AddProblemDialog shipment={shipment} held={held} send={send} onClose={() => setAdding(false)} />}
      {move && <MoveDialog row={move.row} to={move.to} held={held} onClose={() => setMove(null)} onSend={async (note) => {
        const out = await act(move.row, move.to, note)
        if (out !== 'refused') setMove(null)
      }} />}
    </div>
  )
}

function ProblemCard({ row, held, touch, onAct, onAsk }: {
  row: ProblemView; held: string | null; touch: boolean; onAct: (row: ProblemView, to: ProblemMove) => unknown; onAsk: (to: ProblemMove) => void
}) {
  const actions = problemActions(row.status)
  return (
    <Card padded className={s.problemCard}>
      <div className={s.cardHead}>
        <span className={s.problemReason}><AlertTriangle size={14} aria-hidden /> {row.reason}</span>
        <Pill tone={row.pill.tone} dot size="sm">{row.pill.word}</Pill>
      </div>
      {row.line && <Product line={row.line} />}
      <p className={s.problemMeta}>
        {row.qty && <b>{row.qty}</b>}
        {row.qty && ' · '}
        {row.money ? <>{withLock(row.money.main)}{row.money.original && <span className={s.muted}> {row.money.original}</span>} at stake</> : 'not priced'}
        {' · '}{row.who} · {row.when}
      </p>
      <p className={s.para}>{row.text}</p>
      {row.claimed.length > 0 && <p className={s.para}>{row.claimed.map((l) => `${l.sku} × ${l.quantity}`).join(', ')}</p>}
      {row.steps.map((x) => <p key={x.id} className={s.note}>{x.what}{x.note && <>: {x.note}</>}</p>)}
      {actions.length > 0 && (
        <div className={touch ? s.problemActionsTouch : s.problemActions}>
          {actions.map((a, i) => (
            <Button key={a.to} size={touch ? 'md' : 'sm'} touch={touch} variant={touch || i < 2 ? 'secondary' : 'quiet'} heldReason={held}
              onClick={() => (a.asks ? onAsk(a.to) : void onAct(row, a.to))}>
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </Card>
  )
}

function MoveDialog({ row, to, held, onClose, onSend }: { row: ProblemView; to: ProblemMove; held: string | null; onClose: () => void; onSend: (note: string) => Promise<void> }) {
  const words = MOVE_WORDS[to]
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const missing = words.needsNote && !note.trim()
  const go = async () => {
    if (missing || busy) return
    setBusy(true)
    await onSend(note)
    setBusy(false)
  }
  return (
    <Modal open onClose={onClose} size="md" title={words.title} subtitle={[row.reason, row.line?.sku, row.qty].filter(Boolean).join(' · ')}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant={to === 'DISPUTED' ? 'secondary' : 'primary'} onClick={() => void go()} heldReason={held ?? (busy ? 'Working…' : missing ? 'Write a note first.' : null)}>{words.button}</Button>
      </>}>
      <div className={s.stack}>
        <Field label={words.needsNote ? 'Note' : 'Note (optional)'} hint={words.note}>
          <Textarea data-autofocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} limit={500} />
        </Field>
        <p className={s.note}>Sent with the status you see ({row.pill.word}). If someone changed it meanwhile, nothing is written and you see the new one.</p>
      </div>
    </Modal>
  )
}

const SHIP_LEVEL = new Set<ProblemReason>(['LATE_ARRIVAL', 'COST_VARIANCE'])

function AddProblemDialog({ shipment, held, send, onClose }: { shipment: WindowShipment; held: string | null; send: WindowSend; onClose: () => void }) {
  const [d, setD] = useState<AddProblemDraft>(() => emptyDraft(shipment))
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  // IB-9 — one key per Add attempt: kept for Try again (same form), a new one after an edit; the server records it once.
  const attempt = useRef<CreateAttempt | null>(null)
  const suggested = suggestedCost(d, shipment)
  const cost = d.costTyped ? d.cost : suggested?.amount ?? ''
  const draft = { ...d, cost }
  const out = addProblemBody(draft, shipment)
  const err = (field: string) => (tried && !out.ok && out.field === field ? out.error : undefined)
  const words = sideWords(draft)
  const stored = storedAsWords(draft, shipment)
  const sideFixed = d.reasonCode === 'SHORT_SHIP' || d.reasonCode === 'OVER_SHIP'
  const title = shipment.purchaseOrder?.poNumber ?? shipment.reference ?? 'This shipment'

  const save = async () => {
    setTried(true)
    if (!out.ok || busy) return
    setBusy(true)
    attempt.current = createAttempt(attempt.current, out.body, () => newTapKey())
    const result = await send({
      method: 'POST', path: `/fulfillment/inbound/${encodeURIComponent(shipment.id)}/discrepancies`, body: { ...out.body, idempotencyKey: attempt.current.key },
      done: () => ({ tone: 'success', title: 'Problem added', desc: 'It counts for the supplier claim and the PDF.' }),
      failTitle: 'The problem was not added',
    })
    setBusy(false)
    if (result !== 'refused') onClose()
  }

  return (
    <Modal open onClose={onClose} size="md" title="Add a problem" subtitle={`${title} · counts for the supplier claim and the PDF`}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={() => void save()} heldReason={held ?? (busy ? 'Working…' : null)}>Add problem</Button>
      </>}>
      <div className={s.stack}>
        <div className={s.formRow}>
          <Field label="Reason">
            <Select data-autofocus value={d.reasonCode} onChange={(e) => setD({ ...d, reasonCode: e.target.value as ProblemReason })}>
              {PROBLEM_REASONS.map((r) => <option key={r.code} value={r.code}>{r.word}</option>)}
            </Select>
          </Field>
          <Field label="Line" error={err('line')}>
            <Select value={d.itemId ?? ''} onChange={(e) => setD({ ...d, itemId: e.target.value || null, costTyped: false })}>
              {SHIP_LEVEL.has(d.reasonCode) && <option value="">The whole shipment</option>}
              {shipment.items.map((l) => <option key={l.id} value={l.id}>{lineOptionWords(l)}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Quantity" error={err('qty')} htmlFor="add-problem-qty"
          hint={words ? <>Say it in words: <b>{words.strong}</b> {words.rest}. Over = more came.</> : 'Over = more came than expected.'}>
          <div className={s.qtyRow}>
            <SegmentedControl ariaLabel="Short or over" size="sm" value={sideOf(d)} disabled={sideFixed}
              options={[{ value: 'short', label: 'Short' }, { value: 'over', label: 'Over' }]}
              onChange={(v) => setD({ ...d, side: v as 'short' | 'over' })} />
            <Input id="add-problem-qty" inputMode="numeric" className={s.qtyInputSm} value={d.qty}
              onChange={(e) => setD({ ...d, qty: e.target.value })} />
            <span className={s.muted}>units</span>
          </div>
        </Field>
        <Field label="Cost at stake" error={err('cost')} hint={[suggested && !d.costTyped ? suggested.words : null, stored].filter(Boolean).join(' · ') || 'Leave it empty when you do not know it yet.'}>
          <Input inputMode="decimal" suffix="€" value={cost} onChange={(e) => setD({ ...d, cost: e.target.value, costTyped: true })} />
        </Field>
        <Field label="Note">
          <Textarea rows={3} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} limit={1000} />
        </Field>
      </div>
    </Modal>
  )
}
