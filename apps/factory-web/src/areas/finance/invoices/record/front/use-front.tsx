'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useOfficeSession } from '../../../../../lib/session/context'
import { useCameIn } from '../../../money/came-in/use-came-in'
import { useUndo } from '../../../../../lib/undo/use-undo'
import { waLink } from '../../../../../lib/whatsapp'
import type { OverrideWarning } from '../../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'
import { noPricesFor } from '../../../../../lib/no-prices/model'
import { useNoPrices } from '../../../../../lib/no-prices/use-no-prices'
import { getInvoicePaper } from '../../../../admin/documents/looks/api'
import { allocatePayment, createCreditNote, getPayment, normalInvoiceNow, reverseAllocation, updateDraft, type Checks, type CreditAsk, type CreditReason, type Invoice, type Related, type Sdi } from '../../../_shared/api'
import { isStepUpCancelled, useCoalesced, useLive, type useStepUp } from '../../../_shared/hooks'
import { idsOf, knownName, money, writeProblem, type FinanceAbilities, type Phrase } from '../../../_shared/model'
import type { PriceCheck } from '../../../../sales/orders/price-check/api'
import { pricesSaid } from './prices-said'
import { getMoneyTopics } from '../../../settings/topics/api'
import { askInvoices, getMailState, getPaperFrame, listPresses, lookBefore, mailInvoice, paperLink, undoPresses, type Look, type MailState, type PaperFrame, type Press } from '../../desk/api'
import { answerOf, beforeOf, pressProblemOf, saidOf, saidOfTaxOffice, warningsOf, type Before } from '../../desk/model'
import { getLanguage, putLanguage, type InvoiceLanguage } from './api'
import { cameInOf, checkRows, happenedOf, pressOn, theirPricesOf, type CameIn, type TaxOffice } from './model'
import { FrontView, type FrontModel, type FrontWindow } from './view/FrontView'

/** What the invoice's front hears beside the invoice itself: its press, its papers and its mail. */
const FRONT_HEARS = /^(money_press|email)\.|^invoice\.(files_attached|courtesy_copy)/

/**
 * The front of one invoice: its paper, and beside it everything a person does with it. A draft goes with one press that waits on the server
 * and is taken back there; an issued one is mailed again, gets money, gives money back. `press` is the band's main button.
 */
export function useInvoiceFront({
  api,
  invoice,
  checks,
  related,
  relatedUnread,
  sdi,
  can,
  prefix,
  today,
  stepUp,
  onChanged,
  onRead,
  onDialog,
  onDialogProblem,
  onDebit,
  onDownload,
  onOpen,
  onCredited,
  slots,
}: {
  readonly api: ApiClient
  readonly invoice: Invoice | null
  readonly checks: Checks | null
  readonly related: Related | null
  /** The orders and the rest beside it could not be read. */
  readonly relatedUnread: boolean
  readonly sdi: Sdi | null
  readonly can: FinanceAbilities
  readonly prefix: string
  readonly today: string
  readonly stepUp: Pick<ReturnType<typeof useStepUp>, 'guard' | 'ensureFresh'>
  readonly onChanged: (next: Invoice) => void
  /** Everything about the invoice is read again. */
  readonly onRead: () => void | Promise<unknown>
  readonly onDialog: (kind: 'lines' | 'details' | 'credit' | 'fix' | 'send') => void
  /** Why the open window's press was refused. */
  readonly onDialogProblem: (words: ReturnType<typeof writeProblem>) => void
  readonly onDownload: (fileId: string) => void
  readonly onOpen: (href: string) => void
  /** The credit note went: its window closes. */
  readonly onCredited: () => void
  /** "Ask for more…"; null: not on this one. */
  readonly onDebit: (() => void) | null
  readonly slots: { readonly precheck?: ReactNode; readonly look?: ReactNode }
}): { readonly node: ReactNode; readonly press: (() => void) | null; readonly pressing: boolean; readonly held: string | null; readonly taxOffice: TaxOffice | undefined; readonly waiting: Press | null; readonly undo: (() => void) | null; /** "Money came in…" for this invoice; null: nothing is open, or not this person's. */ readonly money: (() => void) | null; readonly creditNote: (body: { reason: CreditReason; reasonText: string | null } & CreditAsk, go: boolean) => Promise<void> } {
  const session = useOfficeSession()
  const t = useT('finance-desk')
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  const cameIn = useCameIn({ onBooked: onRead })
  const cameInHere = invoice && can.recordPayments && invoice.status !== 'DRAFT' && (invoice.openAmount ?? 0) > 0 ? () => cameIn.open({ customer: { id: invoice.buyerPartyId, name: knownName(invoice.party), companyId: invoice.companyId }, invoiceId: invoice.id }) : null
  const [look, setLook] = useState<Look | null>(null)
  const [before, setBefore] = useState<Before | null>(null)
  const [paper, setPaper] = useState<{ document: Record<string, unknown>; language: 'it' | 'en'; frame: PaperFrame } | null | 'reading' | 'failed' | 'hidden'>('reading')
  const [presses, setPresses] = useState<readonly Press[]>([])
  const [mail, setMail] = useState<MailState | null>(null)
  const noPrices = useNoPrices(invoice?.buyerPartyId, invoice?.companyId)
  const [tax, setTax] = useState<TaxOffice | undefined>(undefined)
  const [language, setLanguage] = useState<InvoiceLanguage | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const [prices, setPrices] = useState<readonly PriceCheck[]>([])
  /** It could not be asked: that is not "the customer agrees", and the page says so. */
  const [pricesUnread, setPricesUnread] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<Phrase | null>(null)
  const [open, setOpen] = useState<FrontWindow | null>(null)
  const [said, setSaid] = useState<Phrase | null>(null)
  const [anyway, setAnyway] = useState<{ warnings: OverrideWarning[]; run: (override: OverrideInput) => void } | null>(null)
  const id = invoice?.id ?? null
  const version = invoice?.version ?? 0
  const draft = invoice?.status === 'DRAFT'
  const companyId = invoice?.companyId ?? null
  const paperHere = invoice !== null && !isSelfInvoiceDocType(invoice.docType)
  const turn = useRef(0)

  // The paper, who it goes to and what is under way: read again with every version of the invoice.
  const read = useCallback(async () => {
    if (!id || !companyId) return
    const mine = ++turn.current
    const here = () => turn.current === mine
    listPresses(api, companyId).then((rows) => here() && setPresses(rows)).catch(() => undefined)
    if (paperHere)
      getInvoicePaper(api, id)
        .then(async (said) => {
          if (said.document === undefined) return here() && setPaper('hidden')
          if (!said.document) return here() && setPaper(null)
          const frame = await getPaperFrame(api, companyId, said.look?.id ?? null)
          if (here()) setPaper({ document: said.document, language: said.language === 'it' ? 'it' : 'en', frame })
        })
        // A paper that was read stays; without one the page says so.
        .catch(() => here() && setPaper((now) => (now === 'reading' ? 'failed' : now)))
    if (draft && can.manageInvoices)
      lookBefore(api, { invoiceId: id })
        .then((seen) => {
          if (!here()) return
          setLook(seen)
          setBefore((now) => now ?? beforeOf(seen))
          setTax(seen.taxOffice)
        })
        .catch(() => undefined)
    if (!draft) getMailState(api, id).then((state) => here() && setMail(state)).catch(() => undefined)
    if (draft) getLanguage(api, id).then((said) => here() && setLanguage(said)).catch(() => undefined)
  }, [api, id, companyId, draft, paperHere, can.manageInvoices])
  useEffect(() => void read(), [read, version])
  // A press that waits goes, or is refused, without a new version of the invoice; so do its papers and its mail. Without this the page said "goes out in
  // some seconds" of an invoice that never went.
  const hears = useCoalesced(() => void read())
  useLive(
    (change) => {
      if (id && FRONT_HEARS.test(change.type) && idsOf(change.fields).includes(id)) hears()
    },
    () => void read(),
    id !== null,
  )
  useEffect(() => {
    if (!companyId || draft) return
    getMoneyTopics(api, companyId)
      .then(({ topics, inItaly }) => setTax(!inItaly ? null : topics.taxOffice?.accountant ? 'accountant' : topics.taxOffice?.stopped ? topics.taxOffice.stopped : topics.taxOffice?.practice ? 'practice' : topics.taxOffice?.linked ? 'linked' : 'none'))
      .catch(() => undefined)
  }, [api, companyId, draft])

  // What the customer says it costs, where they said it (a person who sees prices and the orders): EVERY order of a collective invoice. Orders or
  // prices that could not be read are said: nobody agreed.
  const asksPrices = draft && can.price && can.viewOrders
  const orderIds = asksPrices ? (related?.orders ?? []).map((order) => order.id).join(',') : ''
  useEffect(() => {
    setPrices([])
    setPricesUnread(false)
    if (orderIds === '') return
    let gone = false
    void pricesSaid(api, orderIds.split(',')).then((said) => {
      if (gone) return
      if (said === 'UNREAD') setPricesUnread(true)
      else setPrices(said)
    })
    return () => {
      gone = true
    }
  }, [api, orderIds])

  const act = async (name: string, run: () => Promise<void>) => {
    if (busy) return
    setBusy(name)
    setProblem(null)
    try {
      await run()
    } catch (error) {
      if (isStepUpCancelled(error)) return
      const words = writeProblem(error)
      setProblem({ key: `finance:${words.key}`, params: words.params })
      if (words.reload) onRead()
    } finally {
      setBusy(null)
    }
  }
  const again = () => {
    onRead()
    void read()
  }

  const takeBack = (going: readonly Press[]) => async (key: string) => {
    const answer = await undoPresses(api, going.map((press) => press.id), key)
    const done = answer.refused.find((row) => row.code === 'ACTED')
    if (done) setProblem({ key: 'undo.done', params: { count: 1, numbers: done.number ?? '—' } })
    return answer.takenBack === 0 ? ('said' as const) : undefined
  }
  /** The one press for a draft of this customer: this invoice, or the credit note just made for it. */
  const send = async (goods: { invoiceId: string; version: number }, ticks: { mail: boolean; taxOffice?: boolean; contactId: string | null; message: string }, override?: OverrideInput): Promise<boolean> => {
    const asked = await stepUp.guard('stepUp.sentence.issue', () => askInvoices(api, { items: [{ ...goods, ...(ticks.mail && ticks.contactId ? { contactId: ticks.contactId } : {}) }], mail: ticks.mail, ...(ticks.taxOffice === undefined ? {} : { taxOffice: ticks.taxOffice }), ...(ticks.message ? { message: ticks.message } : {}), ...(override ? { override } : {}) }, newIdempotencyKey()))
    const { going, refused } = answerOf(asked)
    setAnyway(null)
    if (going.length > 0) {
      const said = saidOf(going)
      doneWithUndo({ message: t(said.key, said.params), undo: takeBack(going), seconds: asked.waitSeconds, undone: t('undo.said'), onAnswer: again })
      return true
    }
    const problems = refused[0]?.problems ?? []
    const warnings = warningsOf(problems)
    if (warnings) setAnyway({ warnings, run: (reason) =>
        void act('go', async () => {
          await send(goods, ticks, reason)
          again()
        }) })
    else {
      const why = pressProblemOf(problems[0] ?? { code: 'OTHER', path: '', message: '' })
      setProblem({ key: why.from === 'finance' ? `finance:${why.key}` : why.key, params: why.params })
    }
    return false
  }
  const ticksOf = (seen: Look, now: Before) => ({ mail: now.mail && seen.mail.contacts.length > 0, ...saidOfTaxOffice(now), contactId: now.contactId, message: now.message })
  const press = () =>
    void act('go', async () => {
      if (!invoice || !look || !before) return
      await stepUp.ensureFresh('stepUp.sentence.issue')
      await send({ invoiceId: invoice.id, version: invoice.version }, ticksOf(look, before))
      again()
    })

  /** "Give money back…": the credit note is made and goes in one press (or is kept as a draft and opened). */
  const creditNote = async (body: { reason: CreditReason; reasonText: string | null } & CreditAsk, go: boolean): Promise<void> => {
    if (busy || !invoice) return
    setBusy('credit')
    try {
      if (go) await stepUp.ensureFresh('stepUp.sentence.issue')
      const { invoice: note } = await createCreditNote(api, invoice.id, body, newIdempotencyKey())
      const there = `${prefix}/finance/invoices/${note.id}`
      if (!go) return onOpen(there)
      const seen = await lookBefore(api, { invoiceId: note.id })
      const went = await send({ invoiceId: note.id, version: note.version }, ticksOf(seen, beforeOf(seen)))
      onCredited()
      again()
      // It could not go: it stays as a draft, one press away on its own page.
      if (!went) onOpen(there)
    } catch (error) {
      if (!isStepUpCancelled(error)) onDialogProblem(writeProblem(error))
    } finally {
      setBusy(null)
    }
  }

  const waiting = invoice ? pressOn(presses, invoice.id) : null
  const undo = waiting?.mayUndo ? () =>
        void act('undo', async () => {
          await takeBack([waiting])(newIdempotencyKey())
          again()
        })
    : null

  const model: FrontModel | null = invoice
    ? {
        prefix,
        can,
        invoice,
        paper: typeof paper === 'string' ? null : paper,
        paperHidden: paper === 'hidden',
        paperRead: paperHere && (paper === 'reading' || paper === 'failed') ? paper : null,
        checks: draft ? checkRows(invoice, checks) : [],
        checksRead: checks !== null,
        pricesUnread: pricesUnread || (asksPrices && relatedUnread),
        theirPrices: prices.flatMap((check) => theirPricesOf(invoice, check, (amount) => money(amount, invoice.currency, locale))),
        look,
        before,
        taxOffice: tax,
        language,
        waiting,
        happened: draft ? [] : happenedOf(invoice, mail, sdi, tax, today),
        cameIn: cameInOf(related),
        related,
        mail,
        noPrices,
        link,
        busy,
        problem,
        window: open,
        mayRemoveMoney: session.permissions.includes('payments.record'),
        mayRemind: session.permissions.includes('receivables.reminders.approve') || session.permissions.includes('receivables.reminders.manage'),
      }
    : null

  const paperHref = async (): Promise<string> => link ?? (await paperLink(api, id!)).url
  return {
    press: draft && can.issueInvoices && look && before ? press : null,
    pressing: busy === 'go',
    /** Why the press waits: the person named for the mail sees no prices. */
    held: before?.mail && noPricesFor(noPrices, { contactId: before.contactId }) ? t('held.noPrices') : null,
    taxOffice: tax,
    waiting,
    undo,
    creditNote,
    money: cameInHere,
    node: model && invoice && (
      <>
        <FrontView
          model={model}
          slots={slots}
          actions={{
            onMoney: cameInHere ?? undefined,
            onBefore: setBefore,
            onUndo: undo ?? undefined,
            onReadAgain: () => {
              setPaper('reading')
              void read()
            },
            onEdit: () => onDialog('lines'),
            onWords: () => onDialog('details'),
            onNormalNow: () =>
              void act('normal', async () => {
                const said = await normalInvoiceNow(api, invoice.id, invoice.version, newIdempotencyKey())
                onChanged(said.invoice)
                onRead()
                toast([said.others.length > 0 ? t('front.normalSplit', { count: said.others.length }) : t('front.normalDone'), said.stayed.length > 0 ? t('front.normalStayed', { what: said.stayed.join(', ') }) : null].filter(Boolean).join(' '), 'success')
              }),
            onFix: () => onDialog('fix'),
            onDue: (day) =>
              void act('due', async () => {
                const instalment = invoice.paymentTerms?.installments?.[0]
                onChanged(await updateDraft(api, invoice.id, { version: invoice.version, payment: { method: instalment?.method ?? 'MP05', dueDate: day || null, iban: instalment?.iban ?? null } }))
              }),
            onLanguage: (code) =>
              void act('language', async () => {
                const said = await putLanguage(api, invoice.id, invoice.version, code)
                setLanguage(said)
                onRead()
              }),
            onOpen: (next) => {
              setProblem(null)
              setOpen(next)
            },
            onGiveBack: () => onDialog('credit'),
            onDebit: onDebit ?? undefined,
            onDownload: () => (invoice.pdfFileId ? onDownload(invoice.pdfFileId) : setProblem({ key: 'mail.why.NO_PAPER' })),
            onMail: (contactId, message) =>
              void act('mail', async () => {
                const sent = await mailInvoice(api, invoice.id, { contactId, ...(message.trim() ? { message: message.trim() } : {}) }, newIdempotencyKey())
                setOpen(null)
                setProblem(null)
                void read()
                setSaid({ key: 'front.sentAgain', params: { to: sent.to.join(', ') } })
              }),
            onCopy: () =>
              void act('copy', async () => {
                const url = await paperHref()
                await navigator.clipboard.writeText(url)
                setLink(url)
              }),
            onWhatsApp: () =>
              void act('whatsapp', async () => {
                const url = await paperHref()
                setLink(url)
                window.open(waLink(mail?.phone, t('unsent.message', { number: invoice.number ?? '—', link: url })), '_blank', 'noopener')
              }),
            onTakeOff: (row: CameIn, why: string) =>
              void act('off', async () => {
                await reverseAllocation(api, row.paymentId, row.allocationId, why)
                setOpen(null)
                again()
                doneWithUndo({
                  message: t('front.off.done'),
                  undo: async () => {
                    const payment = await getPayment(api, row.paymentId)
                    await allocatePayment(api, row.paymentId, payment.version, [{ invoiceId: invoice.id, ...(row.amount !== undefined ? { amount: row.amount } : {}) }])
                  },
                  undone: t('front.off.back'),
                  onAnswer: again,
                })
              }),
          }}
          said={said}
        />
        {cameIn.element}
        <DoItAnywayWindow open={anyway !== null} onClose={() => setAnyway(null)} warnings={anyway?.warnings ?? []} act={{ words: t('go.send'), run: (override) => anyway?.run(override), busy: busy !== null }} />
      </>
    ),
  }
}
