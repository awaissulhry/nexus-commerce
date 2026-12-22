'use client'

/**
 * Replenishment › By supplier — Draft & send (board R10), the same dialog idea as the Suggestions bulk draft (R03):
 *
 *   1 · Confirm   one row per supplier, by NAME: country · currency · shipping · SKUs · units · €; MOQ met / below with
 *                 "Round up to MOQ"; an open draft says which lines join it (no second PO, B4) and which it raises; a switch per supplier;
 *                 "Made in house" SKUs become work orders in the same step. Quantities edit in the supplier lines (R07).
 *   2 · Result    each PO with its lines and value (€ first, the supplier's currency after it), Factory PDF, E-mail, Copy
 *                 e-mail; the work orders apart; what the server skipped and the lines at 0, listed.
 *   3 · E-mail    a preview first: To, contact, terms, the mail text, the PDF; "Open in mail app" opens the person's own
 *                 mail app (mailto, as today). Nexus sends nothing; the PO stays a draft until it is marked sent.
 *
 * Draft sends ONE POST …/bulk-draft-po (one transaction, RP-1a) with ONE Idempotency-Key for the press
 * (`supplierModel.bulkDraftIntent` → `lib/command-key`): a double click or a retry after no answer replays the first.
 */
import { useMemo, useState } from 'react'
import { Copy, Download, ExternalLink, FileText, Info, Mail } from 'lucide-react'
import { Banner, Modal, SummaryTable, useToast } from '@/design-system/components'
import { Button, Pill, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import {
  createLabel, draftAnswerFrom, draftRequest, draftTotals, mailtoHref, openDraftWords, resultRows, skippedWords, supplierMail, type DraftAnswer, type DraftGroup, type ResultRow,
} from '../_suggestions/bulkModel'
import { orderAsk, rowValueCents, type SuggestionRow } from '../_suggestions/suggestionsModel'
import {
  bulkDraftIntent, draftAllLabel, euros, foreignValueWords, moqWords, roundUpToMoq, sendingLines, supplierMeta, toDraftGroups, valueWords, zeroLines,
  type SupplierGroup, type SupplierInfo,
} from './supplierModel'
import s from './supplier.module.css'

export interface DraftSendModalProps {
  /** The suppliers asked for (the dialog may switch some off). */
  groups: readonly SupplierGroup[]
  /** Made SKUs with no open work order: they become work orders in the same step. */
  make: readonly SuggestionRow[]
  notes: Readonly<Record<string, string>>
  suppliers: ReadonlyMap<string, SupplierInfo>
  heldReason: string | null
  /** "Round up to MOQ" sets these quantities on the page. */
  onQtys: (next: Record<string, number>) => void
  onClose: () => void
  /** The drafts were made: the page reads again. */
  onDone: (keys: readonly string[]) => void
  /** A 409 from the server, in its own words. */
  onConflict: (sentence: string) => void
}

const pdfUrl = (id: string) => `${getBackendUrl()}/api/fulfillment/purchase-orders/${encodeURIComponent(id)}/factory.pdf`

const dayTime = (at: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(at).replace(',', '')

export function DraftSendModal({ groups, make, notes, suppliers, heldReason, onQtys, onClose, onDone, onConflict }: DraftSendModalProps) {
  const { toast } = useToast()
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set())
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ answer: DraftAnswer; draftGroups: DraftGroup[]; zero: string[]; at: number } | null>(null)
  const [mailFor, setMailFor] = useState<ResultRow | null>(null)

  const included = useMemo(() => groups.filter(g => !off.has(g.key) && sendingLines(g).length > 0), [groups, off])
  const makeLines = make.map(r => ({ row: r, qty: orderAsk(r) })).filter(l => l.qty > 0)
  const units = included.reduce((n, g) => n + g.units, 0) + makeLines.reduce((n, l) => n + l.qty, 0)
  const cents = included.reduce((n, g) => n + g.valueCents, 0) + makeLines.reduce((n, l) => n + (rowValueCents(l.row, l.qty) ?? 0), 0)
  const key = commandKeyFor(bulkDraftIntent(included, makeLines.map(l => ({ productId: l.row.productId, qty: l.qty }))))

  const draftGroupsNow = (): DraftGroup[] => {
    const list = toDraftGroups(included, notes)
    if (makeLines.length) {
      list.push({
        key: 'make', kind: 'make', supplierId: null, name: 'Work orders · made in-house', currency: 'EUR', fxRate: null, leadTimeDays: null,
        openDraft: null, skipped: false, fill: null, note: '',
        lines: makeLines.map(l => ({ ...l, ask: l.qty, raise: null, on: true, leftOut: null })),
      })
    }
    return list
  }

  const create = async () => {
    if (creating || done || heldReason) return
    const dg = draftGroupsNow()
    const body = draftRequest(dg)
    if (!body.items.length) return
    setCreating(true)
    setError(null)
    try {
      const r = await sendCommand(key, `${getBackendUrl()}/api/fulfillment/replenishment/bulk-draft-po`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (r.conflict) { setError(commandConflictMessage(r.conflict, 'draft request')); return }
      if (r.response.status === 409) { onConflict((r.body as { error?: string } | null)?.error ?? 'Someone changed these suppliers first. Nothing new was made.'); return }
      const a = r.response.ok ? draftAnswerFrom(r.body) : null
      if (!a) { setError((r.body as { error?: string } | null)?.error ?? `Nexus answered ${r.response.status}. Nothing was made.`); return }
      setDone({ answer: a, draftGroups: dg, zero: zeroLines(included), at: Date.now() })
      onDone(included.map(g => g.key))
    } catch {
      setError('Not sure if the drafts were made: Nexus did not answer. Press Draft again: the same request never makes a second set of POs.')
    } finally {
      setCreating(false)
    }
  }

  if (mailFor) {
    return <MailPreview row={mailFor} done={done} suppliers={suppliers} onClose={() => setMailFor(null)} onCopied={() => toast('E-mail copied.', 'success')} />
  }

  if (done) {
    const { answer, draftGroups } = done
    const made = resultRows(answer, draftGroups)
    const pos = made.filter(m => m.kind === 'po')
    const wos = made.filter(m => m.kind === 'wo')
    const skipped = [...skippedWords(answer, draftGroups.flatMap(g => g.lines.map(l => l.row))), ...done.zero]
    return (
      <Modal
        open
        size="xl"
        onClose={onClose}
        title={`${pos.length} ${pos.length === 1 ? 'draft' : 'drafts'} ready`}
        subtitle={`Drafted ${dayTime(done.at)}. Open each on Purchase orders to approve and send; or send the supplier the factory PDF now.`}
        footer={(
          <>
            <Button asChild><Link href="/fulfillment/purchase-orders?status=DRAFT"><ExternalLink size={13} aria-hidden /> Open Purchase orders</Link></Button>
            <Button variant="primary" onClick={onClose}>Done</Button>
          </>
        )}
      >
        <SummaryTable
          label="Drafts made"
          density="roomy"
          stackOnPhone
          columns={['PO', 'Supplier', 'Lines', 'Value', 'Send to the supplier']}
          align={['left', 'left', 'left', 'left', 'left']}
          widths={['110px', '22%', '22%', '16%', undefined]}
          rows={pos.map(m => {
            const g = groups.find(x => x.supplierId === answer.createdPos.find(p => p.id === m.id)?.supplierId)
            // With a raise the supplier's lines are on two rows or partly there already: only the euros are worked out per PO.
            const foreign = g && !answer.raised?.some(r => r.supplierId === g.supplierId) ? foreignValueWords(g) : null
            const mail = mailOf(m, draftGroups, answer)
            return {
              id: m.id,
              cells: [
                <Link key="po" href={`/fulfillment/purchase-orders/${encodeURIComponent(m.id)}`} className="nds-cell-title-link">{m.ref}</Link>,
                <span key="s">{m.forWhom}</span>,
                <span key="l">{m.detail}</span>,
                <span key="v">{m.valueCents == null ? '—' : euros(m.valueCents)}{foreign && <span className={s.foreign}> {foreign}</span>}</span>,
                <div key="a" className={s.rowActions}>
                  <Button size="sm" asChild><a href={pdfUrl(m.id)} target="_blank" rel="noopener"><Download size={13} aria-hidden /> Factory PDF</a></Button>
                  {!m.raisedOnly && <Button size="sm" onClick={() => setMailFor(m)}><Mail size={13} aria-hidden /> E-mail</Button>}
                  {!m.raisedOnly && (
                    <Button size="sm" variant="quiet" onClick={() => { void navigator.clipboard?.writeText(mailText(m, mail)).then(() => toast('E-mail copied.', 'success')) }}>
                      <Copy size={13} aria-hidden /> Copy e-mail
                    </Button>
                  )}
                </div>,
              ],
            }
          })}
        />
        <p className={s.cardSub}>
          {wos.length > 0 ? `Work ${wos.length === 1 ? 'order' : 'orders'} ${wos.map(w => w.ref).join(', ')} planned for ${wos.length} ${wos.length === 1 ? 'SKU' : 'SKUs'}. ` : ''}
          Skipped: {skipped.length ? skipped.join(' · ') : 'none'}. A second press finds these drafts and drafts nothing new.
        </p>
      </Modal>
    )
  }

  const held = heldReason ?? (creating ? 'Drafting…' : included.length + makeLines.length === 0 ? 'Switch on at least one supplier' : null)
  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      closeHeld={creating ? 'The drafts are being made' : null}
      title={draftAllLabel(groups.length)}
      subtitle="One draft per supplier, by name. Made SKUs become work orders in the same step. Nothing is sent yet."
      footer={(
        <div className={s.footRow}>
          <span className={s.cardSub}>{units.toLocaleString('en-GB')} units · {euros(cents)} · lines at 0 are skipped and listed</span>
          <span className={s.rowActions}>
            <Button onClick={onClose} heldReason={creating ? 'The drafts are being made' : null}>Cancel</Button>
            <Button variant="primary" onClick={() => void create()} heldReason={held} aria-busy={creating || undefined}>
              {creating ? 'Drafting…' : createLabel(draftTotals(draftGroupsNow()), 'Draft')}
            </Button>
          </span>
        </div>
      )}
    >
      {error && <Banner tone="danger" title="Nothing was made">{error}</Banner>}
      <div className={s.planList}>
        {groups.map(g => {
          const on = !off.has(g.key)
          const m = moqWords(g.moq)
          const go = sendingLines(g).length
          const raise = roundUpToMoq(g)
          const open = g.openDraft
          return (
            <section key={g.key} className={s.planRow} aria-label={g.name}>
              <div className={s.cellStack}>
                <b>{g.name}</b>
                <span className={s.cardSub}>{[supplierMeta(g), `${go} ${go === 1 ? 'SKU' : 'SKUs'}`, `${g.units.toLocaleString('en-GB')} u`, valueWords(g)].filter(Boolean).join(' · ')}</span>
                {open && (
                  <span className={s.skipNote}>
                    <Info size={13} aria-hidden /> Has draft <Link href={`/fulfillment/purchase-orders/${encodeURIComponent(open.purchaseOrderId)}`} className="nds-cell-title-link">{open.poNumber}</Link> already. {openDraftWords(toDraftGroups([g])[0])}
                  </span>
                )}
              </div>
              <div className={s.planRight}>
                {m.label && (
                  <span className={s.cellStack}>
                    <span><Pill tone={g.moq.kind === 'met' ? 'success' : 'warning'}>{m.label}</Pill></span>
                    <span className={s.cellSub}>{m.sub}</span>
                  </span>
                )}
                {g.moq.kind === 'below' && Object.keys(raise).length > 0 && (
                  <Button size="sm" heldReason={heldReason} onClick={() => onQtys(raise)}>Round up to MOQ</Button>
                )}
                <Toggle checked={on} aria-label={`Draft a PO for ${g.name}`} onChange={next => setOff(o => { const n = new Set(o); if (next) n.delete(g.key); else n.add(g.key); return n })} disabled={creating} />
              </div>
            </section>
          )
        })}
        {makeLines.length > 0 && (
          <section className={s.planRow} aria-label="Made in house">
            <span><b>Made in house</b> <span className={s.cardSub}>{makeLines.length} {makeLines.length === 1 ? 'SKU' : 'SKUs'} → {makeLines.length} work {makeLines.length === 1 ? 'order' : 'orders'}</span></span>
          </section>
        )}
      </div>
    </Modal>
  )
}

function mailOf(m: ResultRow, groups: readonly DraftGroup[], answer: DraftAnswer | null): { subject: string; body: string } {
  const supplierId = answer?.createdPos.find(p => p.id === m.id)?.supplierId ?? null
  const g = groups.find(x => x.kind === 'supplier' && x.supplierId === supplierId)
  return supplierMail(m.ref, m.forWhom, g?.lines.filter(l => l.on && !l.leftOut) ?? [])
}

function mailText(m: ResultRow, mail: { subject: string; body: string }): string {
  return `${m.email ? `To: ${m.email}\n` : ''}Subject: ${mail.subject}\n\n${mail.body}`
}

/** R10 step 3: the e-mail to the supplier, previewed. Only "Open in mail app" leaves Nexus, into the person's own mail app. */
function MailPreview({ row, done, suppliers, onClose, onCopied }: {
  row: ResultRow
  done: { answer: DraftAnswer; draftGroups: DraftGroup[] } | null
  suppliers: ReadonlyMap<string, SupplierInfo>
  onClose: () => void
  onCopied: () => void
}) {
  const mail = mailOf(row, done?.draftGroups ?? [], done?.answer ?? null)
  const po = done?.answer.createdPos.find(p => p.id === row.id)
  const info = po?.supplierId ? suppliers.get(po.supplierId) ?? null : null
  const email = row.email ?? info?.email ?? null
  const phone = info?.phone?.trim() || null
  const noMail = `${row.forWhom} has no e-mail on file. Set one on the supplier, or copy the e-mail.`
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`E-mail ${row.forWhom}`}
      subtitle="Opens your mail app with this text; Nexus does not send it. Download the PDF and add it there. The PO stays a draft until you mark it sent."
      footer={(
        <div className={s.footRow}>
          <Button onClick={() => { void navigator.clipboard?.writeText(mailText({ ...row, email }, mail)).then(onCopied) }}><Copy size={13} aria-hidden /> Copy e-mail</Button>
          <span className={s.rowActions}>
            <Button asChild><a href={pdfUrl(row.id)} target="_blank" rel="noopener"><Download size={13} aria-hidden /> Download PDF</a></Button>
            {email
              ? <Button variant="primary" asChild><a href={mailtoHref(email, mail)}><ExternalLink size={13} aria-hidden /> Open in mail app</a></Button>
              : <Button variant="primary" heldReason={noMail}><ExternalLink size={13} aria-hidden /> Open in mail app</Button>}
          </span>
        </div>
      )}
    >
      {!email && <Banner tone="info" title="No e-mail on file">{noMail}</Banner>}
      <div className={s.mailGrid}>
        <a className={s.pdfThumb} href={pdfUrl(row.id)} target="_blank" rel="noopener" aria-label={`The factory PDF of ${row.ref}`}>
          <b>{row.ref}</b>
          <FileText size={28} aria-hidden />
          <span>factory.pdf</span>
        </a>
        <div className={s.cellStack}>
          <div className={s.mailFacts}>
            <span className={s.cellStack}><span className={s.factLabel}>To</span><span>{email ?? '—'}</span></span>
            <span className={s.cellStack}><span className={s.factLabel}>Contact</span><span>{info?.contactName?.trim() || '—'}</span></span>
            <span className={s.cellStack}><span className={s.factLabel}>Terms</span><span>{info?.paymentTerms?.trim() || '—'}</span></span>
          </div>
          <pre className={s.mailText}>{`${email ? `To: ${email}\n` : ''}Subject: ${mail.subject}\n\n${mail.body}`}</pre>
          {phone && <span className={s.cardSub}>Or call <a href={`tel:${phone.replace(/\s+/g, '')}`}>{phone}</a></span>}
        </div>
      </div>
    </Modal>
  )
}
