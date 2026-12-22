'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
// owr-ov-d1 (BLOCKS D54): the override kit's window — a blocked customer's invoice or credit note issued with the reason.
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { downloadLink } from '../../../../record-panels/api'
import { WithMessages } from '../../../../record-panels/i18n'
import { readFromStore, storeUrl } from '../../../../record-panels/store'
import {
  correctInvoice,
  createCreditNote,
  deleteDraft,
  getChecks,
  getInvoice,
  getRelated,
  getSdi,
  issueInvoice,
  makeFiles,
  removeDeduction,
  replaceLines,
  sendToSdi,
  updateDraft,
  type Checks,
  type Invoice,
  type Related,
  type Sdi,
} from '../../_shared/api'
import { isStepUpCancelled, useCoalesced, useLive, useStepUp } from '../../_shared/hooks'
import { olderRead } from '../../../../lib/records/older-read' // fx-11: a read older than the record held is dropped
import { abilitiesOf, lineInputsOf, readProblem, recordTouched, romeToday, writeProblem } from '../../_shared/model'
import { releaseOverpayment } from '../daily/api'
import { withCharge, withoutLine } from '../daily/model'
import { PART_LOADING, tabOf, type InvoiceDepthSlots, type InvoiceRecordModel, type Loaded, type Part, type RecordDialog } from './record-model'
import { InvoiceRecordView } from './view/InvoiceRecordView'
// B-W2b-417: invoices in depth — the test-mode banner, stamp duty decided, the balance before shipping, the VAT time limit, the debit note.
import { useT } from '../../../../lib/i18n/provider'
import { BalanceBeforeShipping } from '../balance/BalanceBeforeShipping'
// B-W2b-GB02 (G088): a deposit paid without a deposit invoice, carried onto this invoice.
import { DepositCarry } from '../carry/DepositCarry'
import { DebitNote } from '../debit-note/DebitNote'
import { VatTimeLimit } from '../debit-note/VatTimeLimit'
import { StampDutyCheck } from '../stamp-duty/StampDutyCheck'
import { DEPTH } from '../test-mode/depth'
import { TestModeBanner } from '../test-mode/TestModeBanner'
import { DepthWord } from '../test-mode/view/DepthWord'
// A draft's paper: its look, and the words of the look's own columns.
import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { InvoicePaperCard } from '../../../admin/documents/looks/invoice/InvoicePaperCard'
// B-W2b-GB02 (G152): the declaration of intent a draft rests on.
import { DeclarationPick } from '../intent/DeclarationPick'
// ---- B-TH-268: the docked thread on the invoice (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'

/**
 * `/w/<company>/finance/invoices/<id>` (SCR-081): loads the invoice (invoices.view; the API checks its company and
 * customer), what its tabs show — the checks before issue (a draft), its DDTs, deductions, credit notes, payments and its
 * orders' deposits, where it is at SDI (issued) — and does what the view asks, one write at a time, each with the
 * invoice's version as read (a 409 reads it again and says so): Check and issue then send to SDI (P1: a confirm dialog;
 * a fresh authenticator code first), fix a rejected one and send it again with the same number and date, a credit note
 * (TD04) as a new draft, a draft's lines and text, remove a deduction, delete a draft, make missing files, the PDF and
 * the XML. Live: events that name the invoice or a record beside it read it again.
 */
export function InvoiceRecord({ invoiceId }: { invoiceId: string }) {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', DEPTH, 'lists', 'records']}>
      <RecordContainer invoiceId={invoiceId} />
    </WithMessages>
  )
}

const part = <T,>(value: T): Part<T> => ({ value, problem: null })

function RecordContainer({ invoiceId }: { invoiceId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const tab = tabOf(params?.get('tab'))
  const prefix = pathname.replace(/\/finance\/invoices\/[^/]+\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])

  const [invoice, setInvoice] = useState<Loaded<Invoice>>({ status: 'loading' })
  const current = useRef<Invoice | null>(null)
  const [checks, setChecks] = useState<Part<Checks> | null>(null)
  const [related, setRelated] = useState<Part<Related>>(PART_LOADING)
  const [sdi, setSdi] = useState<Part<Sdi> | null>(null)
  const sdiRef = useRef<Sdi | null>(null)
  const [pdf, setPdf] = useState<InvoiceRecordModel['pdf']>({ status: 'idle', src: null })
  // B-W2a-80: the list's row verb "Credit note" lands with `?do=credit` (the dialog opens once the invoice is read).
  const [dialog, setDialog] = useState<RecordDialog | null>(params?.get('do') === 'credit' ? { kind: 'credit' } : null)
  const dialogRef = useRef<RecordDialog | null>(null)
  dialogRef.current = dialog
  const [busy, setBusy] = useState(false)
  const [issueAsk, setIssueAsk] = useState<{ readonly warnings: readonly OverrideWarning[]; readonly send: boolean } | null>(null)
  const [notice, setNotice] = useState<InvoiceRecordModel['notice']>(null)
  const [dialogProblem, setDialogProblem] = useState<InvoiceRecordModel['dialogProblem']>(null)
  const [resendProblems, setResendProblems] = useState<InvoiceRecordModel['resendProblems']>(null)
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)
  const w = useT(DEPTH)
  const t = useT('finance') // owr-ov-d1 (BLOCKS D54): the act's own words in the "Do it anyway…" window
  const [debitOpen, setDebitOpen] = useState(false)

  const loadParts = useCallback(
    (value: Invoice) => {
      getRelated(api, value.id)
        .then((answer) => setRelated(part(answer)))
        .catch((error: unknown) => setRelated({ value: null, problem: readProblem(error) }))
      if (value.status === 'DRAFT') {
        setSdi(null)
        sdiRef.current = null
        setChecks((known) => known ?? PART_LOADING)
        getChecks(api, value.id)
          .then((answer) => setChecks(part(answer)))
          .catch((error: unknown) => setChecks({ value: null, problem: readProblem(error) }))
      } else {
        setChecks(null)
        setSdi((known) => known ?? PART_LOADING)
        getSdi(api, value.id)
          .then((answer) => {
            sdiRef.current = answer
            setSdi(part(answer))
          })
          .catch((error: unknown) => setSdi({ value: null, problem: readProblem(error) }))
      }
    },
    [api],
  )

  // fx-11 (end check): the page never goes back to an older version of its invoice (olderRead, as the purchase order since fx-10): a live
  // re-read that left before a write and answered after it would put the invoice as it was back, and the next write would send that
  // version and be refused as changed (409). Such a read is dropped: the write's own answer is newer, and its event reads it again.
  const setValue = useCallback((next: Invoice): boolean => {
    if (olderRead(current.current, next)) return false
    current.current = next
    setInvoice({ status: 'ready', value: next })
    return true
  }, [])

  const load = useCallback(async () => {
    try {
      const next = await getInvoice(api, invoiceId)
      if (!setValue(next)) return // fx-11: an older read than the page holds
      setChanged(null)
      loadParts(next)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setInvoice({ status: 'not_found' })
      else if (isApiError(error) && error.kind === 'forbidden') setInvoice({ status: 'forbidden' })
      else setInvoice({ status: 'error', problem: readProblem(error) })
    }
  }, [api, invoiceId, setValue, loadParts])

  useEffect(() => {
    setPdf({ status: 'idle', src: null })
    void load()
  }, [load])

  // Live: an event naming this invoice or a record beside it; a dialog with typed work open → "changed · Reload".
  const reread = useCoalesced(() => void load(), 700)
  const known = useMemo(() => {
    if (invoice.status !== 'ready') return null
    const value = invoice.value
    const ids = new Set<string>([value.id, ...(value.salesOrderId ? [value.salesOrderId] : []), ...(value.creditOfId ? [value.creditOfId] : []), ...(value.depositRequestId ? [value.depositRequestId] : [])])
    for (const entry of related.value?.creditNotes ?? []) ids.add(entry.id)
    for (const entry of related.value?.payments ?? []) ids.add(entry.paymentId)
    for (const entry of related.value?.depositRequests ?? []) ids.add(entry.id)
    return ids
  }, [invoice, related.value])
  const knownRef = useRef(known)
  knownRef.current = known
  // owr-b-5a (D12 sample band 2; W12): the band says nothing of the live connection (the shell's "updates paused" notice does): the
  // stream only reads the invoice again here.
  useLive(
    (change) => {
      if (!knownRef.current || !recordTouched(change, knownRef.current)) return
      const open = dialogRef.current
      if (open && (open.kind === 'lines' || open.kind === 'details' || open.kind === 'credit' || open.kind === 'fix')) setChanged({ at: new Date().toISOString() })
      else reread()
    },
    () => void load(),
  )

  /** One write; the invoice it answers (when it answers one) replaces the page's, then the parts are read again. */
  const write = useCallback(
    async (run: () => Promise<Invoice | null>, success: InvoiceRecordModel['notice'], keepDialog = false) => {
      if (busy) return
      setBusy(true)
      setNotice(null)
      setDialogProblem(null)
      try {
        const next = await run()
        if (next) {
          setValue(next)
          loadParts(next)
        } else await load()
        if (!keepDialog) setDialog(null)
        if (success) setNotice(success)
      } catch (error) {
        if (isStepUpCancelled(error)) return
        const words = writeProblem(error)
        if (dialogRef.current) setDialogProblem(words)
        else setNotice({ tone: 'danger', words })
        if (words.reload) void load()
      } finally {
        setBusy(false)
      }
    },
    [busy, load, loadParts, setValue],
  )

  const version = () => current.current?.version ?? 1
  const sendNow = async (key: string) => {
    const fresh = await getSdi(api, invoiceId)
    const answer = await guard('stepUp.sentence.sdi', () => sendToSdi(api, invoiceId, fresh.version, key))
    sdiRef.current = answer
    setSdi(part(answer))
    return answer
  }

  const model: InvoiceRecordModel = { prefix, can, today: romeToday(), tab, invoice, checks, related, sdi, pdf, personId: session.user.id /* B-TH-268 */, changed, notice, busy, dialog, dialogProblem, resendProblems, stepUp }
  const value = invoice.status === 'ready' ? invoice.value : null
  // B-W2b-417: the in-depth parts, each its own container.
  const debitWait = !can.manageInvoices ? w('held.noManage') : value?.status === 'REJECTED' ? w('debit.refusal.REJECTED') : null
  const depth: InvoiceDepthSlots | undefined = value
    ? {
        banner: <TestModeBanner companyId={value.companyId} />,
        precheck:
          value.status === 'DRAFT' ? (
            <>
              <StampDutyCheck
                invoice={value}
                onChanged={(next) => {
                  setValue(next)
                  loadParts(next)
                }}
              />
              {/* B-W2b-GB02 (G152): the declaration of intent the draft rests on (name one, or let it go). */}
              <DeclarationPick
                invoice={value}
                onChanged={(next) => {
                  setValue(next)
                  loadParts(next)
                }}
              />
            </>
          ) : null,
        balance: <BalanceBeforeShipping invoice={value} related={related.value} prefix={prefix} />,
        carry: <DepositCarry invoice={value} />,
        creditWarning: (reason) => <VatTimeLimit invoiceId={value.id} reason={reason} />,
        more: (value.docType === 'TD01' || value.docType === 'TD24') && value.status !== 'DRAFT' ? [{ id: 'debit', label: <DepthWord k="debit.menu" />, disabled: !!debitWait, description: debitWait ?? undefined, onSelect: () => setDebitOpen(true) }] : [],
        // A self-invoice is no paper to a customer.
        paper: value.status === 'DRAFT' && !isSelfInvoiceDocType(value.docType) ? <InvoicePaperCard invoiceId={value.id} version={value.version} prefix={prefix} onVersion={(version) => void (current.current && setValue({ ...current.current, version }))} /> : null,
        dialogs: debitOpen ? <DebitNote kind="debit" fixed={{ id: value.id, number: value.number, partyName: value.party.legalName }} onClose={() => setDebitOpen(false)} /> : null,
      }
    : undefined

  // B-TH-268: the docked thread (Head with Activity's doors, files line, Files view, feed, box) — "Reply to" reaches this invoice's own
  // customer only (the API's thread party is its buyer), its files are this invoice's; only with threads.read.
  const readsThreads = session.permissions.includes('threads.read')
  const record = value && readsThreads ? { type: 'Invoice', id: value.id, companyId: value.companyId, siteId: null } : null
  const title = value ? `${value.number ?? value.docType} · ${value.party.legalName}` : ''

  /**
   * Check and issue (then send to SDI, when asked). owr-ov-d1 (BLOCKS D54): a blocked customer answers warnings that may be
   * passed — "Do it anyway…" opens, and its press issues again with the reason (the override kit).
   */
  const issue = (send: boolean, override?: OverrideInput) => {
    // One key per write, kept for its repeat after the code: the API answers the second from its receipt.
    const issueKey = newIdempotencyKey()
    const sendKey = newIdempotencyKey()
    void write(async () => {
      await ensureFresh('stepUp.sentence.issue')
      let issued: Awaited<ReturnType<typeof issueInvoice>>
      try {
        issued = await guard('stepUp.sentence.issue', () => issueInvoice(api, invoiceId, version(), issueKey, override))
      } catch (error) {
        const warnings = overrideWarningsOf(error)
        if (!warnings) throw error
        setIssueAsk({ warnings, send })
        return null
      }
      setIssueAsk(null)
      const number = issued.invoice.number ?? '—'
      if (!send) {
        setNotice({ tone: issued.filesPending ? 'warning' : 'success', words: { key: issued.filesPending ? 'notice.issuedFilesPending' : 'notice.issued', params: { number } } })
        return issued.invoice
      }
      try {
        await sendNow(sendKey)
        setNotice({ tone: 'success', words: { key: 'notice.issuedSent', params: { number } } })
      } catch (error) {
        setNotice({ tone: 'warning', words: { key: isStepUpCancelled(error) ? 'notice.issuedNotSent' : 'notice.issuedSendFailed', params: { number } } })
      }
      return null
    }, null)
  }

  return (
    <>
    <InvoiceRecordView
      model={model}
      depth={depth}
      thread={value && record ? <OfficeRecordThread docked record={record} title={title} recordLabel={value.number ?? value.docType} party={{ id: value.buyerPartyId, name: value.party.legalName }} partyRole="customer" /> : null}
      actions={{
        onRetry: () => void load(),
        onRetryPart: () => value && loadParts(value),
        onReload: () => void load(),
        onDismissNotice: () => setNotice(null),
        onDialog: (next) => {
          setDialog(next)
          setDialogProblem(null)
          setResendProblems(null)
        },
        onIssue: ({ send }) => issue(send),
        onSend: () => {
          const key = newIdempotencyKey()
          void write(
            async () => {
              await ensureFresh('stepUp.sentence.sdi')
              await sendNow(key)
              return null
            },
            { tone: 'success', words: { key: 'notice.sent' } },
          )
        },
        onFixAndResend: ({ lines, causale }) => {
          const fixKey = newIdempotencyKey()
          const sendKey = newIdempotencyKey()
          void write(
            async () => {
              await ensureFresh('stepUp.sentence.fix')
              const stored = current.current
              if (stored && (lines !== null || causale !== null)) {
                const corrected = await guard('stepUp.sentence.fix', () =>
                  correctInvoice(api, invoiceId, { version: stored.version, ...(lines ? { lines: lineInputsOf(stored.lines, lines) } : {}), ...(causale !== null ? { causale: causale.trim() || null } : {}) }, fixKey),
                )
                if (!corrected.resend.ready) {
                  // Saved, but the resend's checks do not pass yet: the dialog stays and says what is left.
                  setResendProblems(corrected.resend.problems)
                  setDialogProblem({ key: 'fix.notReady' })
                  return corrected.invoice
                }
              }
              await sendNow(sendKey)
              setDialog(null)
              setNotice({ tone: 'success', words: { key: 'notice.resent' } })
              return null
            },
            null,
            true,
          )
        },
        onCreditNote: (input) => {
          const key = newIdempotencyKey()
          void write(
            async () => {
              const answer = await createCreditNote(api, invoiceId, input, key)
              setDialog(null)
              router.push(`${prefix}/finance/invoices/${answer.invoice.id}?tab=lines`)
              return null
            },
            null,
            true,
          )
        },
        onSaveLines: (drafts) => {
          const stored = current.current
          if (!stored) return
          void write(() => replaceLines(api, invoiceId, stored.version, lineInputsOf(stored.lines, drafts)), { tone: 'success', words: { key: 'notice.linesSaved' } })
        },
        onSaveDetails: ({ causale, dueDate }) => {
          const stored = current.current
          if (!stored) return
          const installment = stored.paymentTerms?.installments?.[0]
          void write(
            () =>
              updateDraft(api, invoiceId, {
                version: stored.version,
                causale: causale?.trim() ? causale.trim() : null,
                payment: { method: installment?.method ?? 'MP05', dueDate: dueDate || null, iban: installment?.iban ?? null },
              }),
            { tone: 'success', words: { key: 'notice.detailsSaved' } },
          )
        },
        onDelete: () =>
          void write(async () => {
            await deleteDraft(api, invoiceId, version())
            router.push(`${prefix}/finance/invoices`)
            return null
          }, null),
        onRemoveDeduction: (lineId) => void write(() => removeDeduction(api, invoiceId, lineId, version()), { tone: 'success', words: { key: 'notice.deductionRemoved' } }),
        onAddCharge: (draft) => {
          const stored = current.current
          if (!stored) return
          void write(() => replaceLines(api, invoiceId, stored.version, withCharge(stored, draft)), { tone: 'success', words: { key: 'notice.linesSaved' } })
        },
        onRemoveCharge: (lineId) => {
          const stored = current.current
          if (!stored) return
          void write(() => replaceLines(api, invoiceId, stored.version, withoutLine(stored, lineId)), { tone: 'success', words: { key: 'notice.linesSaved' } })
        },
        onCarry: (note) => {
          const key = newIdempotencyKey()
          void write(async () => {
            await releaseOverpayment(api, invoiceId, note, key)
            return null
          }, { tone: 'success', words: { key: 'notice.carried' } })
        },
        onMakeFiles: () => void write(() => makeFiles(api, invoiceId), { tone: 'success', words: { key: 'notice.filesMade' } }),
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
              setNotice({ tone: 'danger', words: { key: readProblem(error) } })
            }
          })()
        },
        onViewPdf: () => {
          const fileId = current.current?.pdfFileId
          if (!fileId) return
          setPdf({ status: 'loading', src: null })
          void (async () => {
            try {
              const { download } = await downloadLink(api, fileId)
              setPdf({ status: 'ready', src: await readFromStore(download) })
            } catch {
              setPdf({ status: 'error', src: null })
            }
          })()
        },
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
      }}
    />
    <DoItAnywayWindow
      open={issueAsk !== null}
      onClose={() => setIssueAsk(null)}
      warnings={issueAsk?.warnings ?? []}
      act={{ words: t(issueAsk?.send ? 'issue.go' : 'issue.goOnly'), run: (override) => issueAsk && issue(issueAsk.send, override), busy }}
    />
    </>
  )
}
