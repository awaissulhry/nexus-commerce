'use client'

import { BillNeed } from '../self-invoices/BillNeed'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { downloadLink } from '../../../../record-panels/api'
import { storeUrl } from '../../../../record-panels/store'
import { companyToday } from '../../_shared/model'
import { useCoalesced, useLive } from '../../_shared/hooks'
import { olderRead } from '../../../../lib/records/older-read' // fx-11: a read older than the record held is dropped
// B-W2b-425: the leather area check, dual approval and the payment batch.
import { takeBackPaid } from '../../money/to-pay/api'
import { AreaCheck } from '../area-check/AreaCheck'
import { InvoiceClaimsBeside } from '../claims/InvoiceClaimsBeside'
import { GoodsBesideInvoice } from '../goods/GoodsBesideInvoice'
import { DualApproval } from '../dual-approval/DualApproval'
import { PaymentBatch } from '../payment/PaymentBatch'
import {
  acceptDifference,
  addLine,
  approveInvoice,
  disputeInvoice,
  getCandidates,
  getInvoice,
  matchAgain,
  patchLine,
  payInvoice,
  removeLine,
  reopenInvoice,
  sendToBuyer,
  voidInvoice,
  withdrawApproval,
  listInvoices,
  nameInvoice,
  withoutOrder,
  type Candidates,
  type LineFigures,
  type SupplierInvoice,
} from '../api'
import { amountOf, decimalOf, mappingInputOf, payablesCanOf, readProblem, recordTouched, tabOf, writeProblem, refusalPhrase } from '../model'
import type { LineDraft, Loaded, RecordDialog, SupplierInvoiceModel } from './record-model'
import { SupplierInvoiceView } from './view/SupplierInvoiceView'
// ---- B-TH-268: the docked thread on the supplier invoice (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { Alone } from '../../../../lib/alone/Alone'

/**
 * `/w/<company>/finance/payables/<id>` (SCR-153 record): reads the invoice (payables.view over its company AND supplier;
 * the API answers 404 otherwise) and, while its lines may be mapped and the person may map them, the PO lines and
 * subcontract orders they may bill; does what the view asks, one write at a time, each with the invoice's version as read
 * (a 409 reads it again and says so): a line's mapping saved as soon as it is picked, an invoice without PO, match again,
 * accept a difference in words, send the differences to the buyer, approve, reject with reason (dispute), withdraw,
 * reopen, void a typed one, mark paid, a typed line changed, added or removed; the PDF through the files route. Live:
 * events naming this invoice — or a receipt that may change its match — read it again.
 */
export function SupplierInvoiceRecord({ invoiceId }: { invoiceId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const pathname = usePathname()
  const params = useSearchParams()
  const tab = tabOf(params?.get('tab'))
  const prefix = pathname.replace(/\/finance\/payables\/[^/]+\/?$/, '')
  const can = useMemo(() => payablesCanOf(session.permissions), [session.permissions])

  const [invoice, setInvoice] = useState<Loaded<SupplierInvoice>>({ status: 'loading' })
  const current = useRef<SupplierInvoice | null>(null)
  const [candidates, setCandidates] = useState<SupplierInvoiceModel['candidates']>(null)
  const [bills, setBills] = useState<SupplierInvoiceModel['bills']>(null)
  const [savingLine, setSavingLine] = useState<string | null>(null)
  const [lineProblem, setLineProblem] = useState<SupplierInvoiceModel['lineProblem']>(null)
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const dialogRef = useRef<RecordDialog | null>(null)
  dialogRef.current = dialog
  const [dialogProblem, setDialogProblem] = useState<SupplierInvoiceModel['dialogProblem']>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<SupplierInvoiceModel['notice']>(null)
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const key = useRef(newIdempotencyKey())

  const readCandidates = useCallback(
    (value: SupplierInvoice) => {
      const open = value.status === 'RECEIVED' || value.status === 'DISPUTED'
      if (!can.manage || !open) {
        setCandidates(null)
        return
      }
      setCandidates((known) => known ?? { value: null, problem: null })
      getCandidates(api, value.id)
        .then((answer: Candidates) => setCandidates({ value: answer, problem: null }))
        .catch((error: unknown) => setCandidates({ value: null, problem: readProblem(error) }))
    },
    [api, can.manage],
  )

  // fx-11 (end check): the page never goes back to an older version of its invoice (olderRead, as the purchase order since fx-10): a live
  // re-read that left before a write and answered after it would put the invoice as it was back, and the next write would send that
  // version and be refused as changed (409). Such a read is dropped: the write's own answer is newer, and its event reads it again.
  const setValue = useCallback((next: SupplierInvoice): boolean => {
    if (olderRead(current.current, next)) return false
    current.current = next
    setInvoice({ status: 'ready', value: next })
    return true
  }, [])

  const load = useCallback(async () => {
    if (!can.view) return
    try {
      const next = await getInvoice(api, invoiceId)
      if (!setValue(next)) return // fx-11: an older read than the page holds
      setChanged(null)
      readCandidates(next)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setInvoice({ status: 'not_found' })
      else if (isApiError(error) && error.kind === 'forbidden') setInvoice({ status: 'forbidden' })
      else setInvoice({ status: 'error', problem: readProblem(error) })
    }
  }, [api, invoiceId, can.view, setValue, readCandidates])

  useEffect(() => {
    void load()
  }, [load])

  const reread = useCoalesced(() => void load(), 700)
  // owr-b-6a (D12, W12): the page reads again on its changes; its live word left the band (no model field for it any more).
  useLive(
    (change) => {
      if (!recordTouched(change, invoiceId)) return
      const open = dialogRef.current
      if (open && open.kind !== 'withoutOrder' && open.kind !== 'removeLine') void (change.own || setChanged({ at: new Date().toISOString() }))
      else reread()
    },
    () => void load(),
    can.view,
  )

  const version = () => current.current?.version ?? 1

  /** The supplier's invoices a credit note may be for (read when its window opens). */
  const readBills = (note: SupplierInvoice) => {
    setBills(null)
    listInvoices(api, { companyId: note.company.id, partyId: note.supplier.id, limit: 200 })
      .then((page) => setBills(page.items))
      .catch((error: unknown) => {
        setBills([])
        setDialogProblem([{ key: readProblem(error) }])
      })
  }

  /** One write; the invoice it answers replaces the page's. A refused one keeps the dialog open with its words. */
  const write = useCallback(
    async (run: (idempotencyKey: string) => Promise<SupplierInvoice>, success: SupplierInvoiceModel['notice'] | ((next: SupplierInvoice) => SupplierInvoiceModel['notice'])) => {
      if (busy) return
      setBusy(true)
      setNotice(null)
      setDialogProblem(null)
      try {
        const next = await run(key.current)
        key.current = newIdempotencyKey()
        setValue(next)
        readCandidates(next)
        setDialog(null)
        const words = typeof success === 'function' ? success(next) : success
        if (words) setNotice(words)
      } catch (error) {
        key.current = newIdempotencyKey()
        const problem = writeProblem(error)
        if (dialogRef.current) setDialogProblem(problem.phrases)
        else setNotice({ tone: 'danger', phrases: problem.phrases })
        if (problem.reload) void load()
      } finally {
        setBusy(false)
      }
    },
    [busy, load, readCandidates, setValue],
  )

  const figuresOf = (draft: LineDraft): LineFigures => {
    const rate = draft.vatRate.trim().replace(',', '.')
    return {
      description: draft.description.trim(),
      itemCode: null,
      quantity: draft.quantity.trim() ? decimalOf(draft.quantity, 4) : null,
      uom: draft.uom.trim() || null,
      unitPrice: draft.unitPrice.trim() ? decimalOf(draft.unitPrice, 6) : null,
      netAmount: amountOf(draft.net)!,
      vatRatePct: rate,
      vatNature: Number(rate) === 0 ? draft.vatNature.trim() || null : null,
    }
  }

  const confirm = (open: RecordDialog) => {
    switch (open.kind) {
      case 'approve':
        // B-W2b-425: above the amount a first yes leaves the invoice RECEIVED: a second person approves it.
        return void write((k) => approveInvoice(api, invoiceId, version(), open.note.trim() || null, k, open.knows === true), (next) => ({ tone: 'success', phrases: [{ key: next.status === 'RECEIVED' ? 'notice.firstApproved' : 'notice.approved' }] }))
      case 'accept':
        return void write((k) => acceptDifference(api, invoiceId, open.matchId, version(), open.note.trim(), k), { tone: 'success', phrases: [{ key: 'notice.accepted' }] })
      case 'sendToBuyer':
        return void write(async (k) => {
          const answer = await sendToBuyer(api, invoiceId, version(), open.message.trim() || null, k)
          setNotice({
            tone: answer.notReached.length > 0 ? 'warning' : 'success',
            phrases: [
              { key: 'notice.sentToBuyer', params: { count: answer.mentioned.length } },
              ...(answer.notReached.length > 0 ? [{ key: 'notice.notReached', params: { count: answer.notReached.length } }] : []),
            ],
          })
          return answer.invoice
        }, null)
      case 'dispute':
        return void write((k) => disputeInvoice(api, invoiceId, version(), open.reason.trim(), k), { tone: 'success', phrases: [{ key: 'notice.disputed' }] })
      case 'withdraw':
        return void write((k) => withdrawApproval(api, invoiceId, version(), open.reason.trim(), k), { tone: 'success', phrases: [{ key: 'notice.withdrawn' }] })
      case 'reopen':
        return void write((k) => reopenInvoice(api, invoiceId, version(), open.reason.trim() || null, k), { tone: 'success', phrases: [{ key: 'notice.reopened' }] })
      case 'void':
        return void write((k) => voidInvoice(api, invoiceId, version(), open.reason.trim(), k), { tone: 'success', phrases: [{ key: 'notice.voided' }] })
      case 'pay':
        return void write((k) => payInvoice(api, invoiceId, version(), open.paidOn, open.paymentRef.trim(), k, false, open.whole === true), { tone: 'success', phrases: [{ key: 'notice.paid' }] })
      case 'moneyBack':
        return void write((k) => payInvoice(api, invoiceId, version(), open.paidOn, open.paymentRef.trim(), k, true), { tone: 'success', phrases: [{ key: 'notice.moneyBack' }] })
      case 'unpay':
        return void write(async (k) => {
          const answer = await takeBackPaid(api, { items: [{ id: invoiceId, version: version() }], reason: open.reason.trim() }, k)
          const code = answer.results[0]?.refusals[0]?.code
          setNotice(answer.takenBack > 0 ? { tone: 'success', phrases: [{ key: 'notice.unpaid' }] } : { tone: 'danger', phrases: [refusalPhrase(code ?? 'other')] })
          return getInvoice(api, invoiceId)
        }, null)
      case 'names':
        return void write((k) => nameInvoice(api, invoiceId, version(), open.creditOfId || null, k), (next) => ({ tone: 'success', phrases: [next.creditOf ? { key: 'notice.named', params: { number: next.creditOf.number } } : { key: 'notice.namedNone' }] }))
      case 'withoutOrder':
        return void write((k) => withoutOrder(api, invoiceId, version(), k), { tone: 'success', phrases: [{ key: 'notice.withoutOrder' }] })
      case 'removeLine':
        return void write((k) => removeLine(api, invoiceId, open.lineId, version(), k), { tone: 'success', phrases: [{ key: 'notice.lineRemoved' }] })
      case 'line':
        return void write(
          (k) =>
            open.lineId
              ? patchLine(api, invoiceId, open.lineId, { version: version(), ...figuresOf(open.draft) }, k)
              : addLine(api, invoiceId, version(), { kind: 'SERVICE', ...figuresOf(open.draft) }, k),
          { tone: 'success', phrases: [{ key: open.lineId ? 'notice.lineSaved' : 'notice.lineAdded' }] },
        )
    }
  }

  const model: SupplierInvoiceModel = { prefix, can, today: companyToday(), tab, invoice, candidates, bills, savingLine, lineProblem, personId: session.user.id /* B-TH-268 */, changed, notice, busy, dialog, dialogProblem }
  const value = invoice.status === 'ready' ? invoice.value : null
  // B-TH-268: the docked thread (Head with Activity's doors, files line, Files view, feed, box) — "Reply to" reaches this invoice's own
  // supplier only (the API's thread party), its files are this invoice's; only with threads.read.
  const record = value && session.permissions.includes('threads.read') ? { type: 'SupplierInvoice', id: value.id, companyId: value.company.id, siteId: null } : null
  const title = value ? `${value.number} · ${value.supplier.name}` : ''

  return (
    <SupplierInvoiceView
      model={model}
      depth={
        value
          ? {
              need: value.status === 'VOIDED' ? null : <BillNeed supplierInvoiceId={value.id} companyId={value.company.id} version={value.version} prefix={prefix} />,
              goods: <GoodsBesideInvoice invoice={value} onWritten={() => void load()} />,
              claims: value.status === 'VOIDED' ? null : <InvoiceClaimsBeside invoice={value} prefix={prefix} onSettled={() => void load()} />,
              area: tab === 'match' ? <AreaCheck invoiceId={value.id} prefix={prefix} version={value.version} /> : null,
              alone: tab === 'approval' && value.approval.alone ? <Alone says={value.approval.alone} companyId={value.company.id} onSwitched={() => void load()} /> : null,
              dual: tab === 'approval' && value.approval.alone !== 'MAY' ? <DualApproval invoiceId={value.id} version={value.version} /> : null,
              // B-TH-268: the payment batch lives in Approval & payment.
              payment: tab === 'approval' ? <PaymentBatch invoiceId={value.id} companyId={value.company.id} prefix={prefix} version={value.version} /> : null,
            }
          : undefined
      }
      thread={value && record ? <OfficeRecordThread docked record={record} title={title} recordLabel={value.number} party={{ id: value.supplier.id, name: value.supplier.name }} partyRole="supplier" /> : null}
      actions={{
        onRetry: () => void load(),
        onRetryCandidates: () => value && readCandidates(value),
        onReload: () => void load(),
        onDismissNotice: () => setNotice(null),
        onDialog: (next) => {
          setDialog(next)
          setDialogProblem(null)
          if (next?.kind === 'names' && dialogRef.current?.kind !== 'names' && value) readBills(value)
        },
        onMap: (lineId, picked) => {
          const input = mappingInputOf(picked)
          const line = current.current?.lines.find((entry) => entry.id === lineId)
          if (!input || !line || savingLine) return
          setSavingLine(lineId)
          setLineProblem(null)
          void (async () => {
            try {
              const next = await patchLine(api, invoiceId, lineId, { version: version(), ...input })
              setValue(next)
            } catch (error) {
              const problem = writeProblem(error)
              setLineProblem({ lineId, phrases: problem.phrases })
              if (problem.reload) void load()
            } finally {
              setSavingLine(null)
            }
          })()
        },
        onMatchAgain: () => void write((k) => matchAgain(api, invoiceId, version(), k), { tone: 'success', phrases: [{ key: 'notice.matched' }] }),
        onConfirm: confirm,
        onDownload: (fileId) => {
          void (async () => {
            try {
              const { download } = await downloadLink(api, fileId)
              const anchor = document.createElement('a')
              anchor.href = storeUrl(download.url)
              anchor.rel = 'noopener'
              document.body.appendChild(anchor)
              anchor.click()
              anchor.remove()
            } catch (error) {
              setNotice({ tone: 'danger', phrases: [{ key: readProblem(error) }] })
            }
          })()
        },
      }}
    />
  )
}
