'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { MenuItemDef } from '@nexus/ui/components'
import { PageRefused } from '../../../../list-frame/ListRefused'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { StepUpModal } from '../../../../lib/i18n/ds-parts'
import { PanelFrame } from './view/PanelFrame'
import { InvoiceWaits } from '../../../_shared/invoice-waits/InvoiceWaits'
import { VatCheck } from '../../../_shared/vat-check/VatCheck'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { saveBytes } from '../../../../lib/order-lines/save-bytes'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { sellsAbroad } from '../../../../lib/session/session'
import { useCameIn } from '../../money/came-in/use-came-in'
import { useUndo } from '../../../../lib/undo/use-undo'
import { waLink } from '../../../../lib/whatsapp'
import type { OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { WithMessages } from '../../../../record-panels/i18n'
import { downloadOrderZip } from '../../../sales/orders/record/band/api'
import { openOrderFile, readOrderFiles } from '../../../_shared/record-thread/api'
import { getInvoice, invoiceFromDdts, invoiceFromShipment } from '../../_shared/api'
import { downloadLink } from '../../../../record-panels/api'
import { storeUrl } from '../../../../record-panels/store'
import { isStepUpCancelled, useCoalesced, useLive, useStepUp } from '../../_shared/hooks'
import { abilitiesOf, namedProblems, readProblem, companyToday, withParams, writeProblem, type Phrase } from '../../_shared/model'
import { getMoneyNumbers, type MoneyNumbers } from '../../_shared/numbers/api'
import { getAgeing, getReminder, getStatement, prepareReminder, sendStatement, type AgeingRow, type Reminder } from '../../receivables/api'
import { receivablesCanOf, RECEIVABLES_NAMESPACE, rowStatement } from '../../receivables/model'
import { StatementDialog, type StatementState } from '../../receivables/view/StatementDialog'
import type { InvoicesPageParts } from '../list/InvoicesPage'
import { answerNotice, freeDeposit, type Asked, askInvoices, askReminders, findPapers, getMailState, getPaperFrame, getWork, type Goods, type InvoiceAsk, listPresses, lookBefore, mailInvoice, type MailState, paperLink, type Press, saySentElsewhere, sendNow, undoPresses, type Work } from './api'
import { answerOf, freeStopOf, beforeOf, deskAddressOf, failedAt, fixLink, goodsOf, groupsOf, heldByLink, holdKey, mayTick, picksOf, pressProblemOf, rowOf, saidOf, saidOfTaxOffice, tabShown, waitingCount, warningsOf, type Before, type DeskTab, type PanelModel, type Row, type RowKind } from './model'
import { DeskView } from './view/DeskView'
import { InvoicePanel } from './view/InvoicePanel'
import { NoPricesWhy } from '../../../../lib/no-prices/NoPricesWhy'
import { useNoPrices } from '../../../../lib/no-prices/use-no-prices'
import { FreePanel, VatPanel, LatePanel, NoPricePanel, NotSentPanel, RefusedPanel, SaidPanel, UnsentPanel, WaitsForFinance } from './view/OtherPanels'
import { OwingList } from './view/OwingList'
import { PapersView, type OrderPaper, type PapersModel } from './view/PapersView'

/**
 * Finance › Invoices: reads what waits, the presses that are under way, the four numbers and who has not paid, and keeps them live; shows the
 * picked row on the side with the paper as it will go. "Invoice and send" asks the server to wait with it: the number is taken there when the
 * seconds are over, also when this page is closed, and Undo is the server's own take-back. `parts`: the list of all invoices, its New menu
 * and its windows (../list/InvoicesPage).
 */
export const DESK_NAMESPACES = ['finance-desk', 'finance', RECEIVABLES_NAMESPACE]

export function InvoicesDesk({ parts }: { readonly parts: InvoicesPageParts }) {
  return (
    <WithMessages namespaces={DESK_NAMESPACES}>
      <Desk parts={parts} />
    </WithMessages>
  )
}

const NO_TICKS: ReadonlySet<string> = new Set()
type Side = { readonly key: string; readonly reminder: Reminder | null; readonly text: { subject: string; body: string } | null; readonly mail: MailState | null; readonly link: string | null; readonly reading: boolean }
const EMPTY_SIDE = (key: string): Side => ({ key, reminder: null, text: null, mail: null, link: null, reading: false })
const NO_PANEL: PanelModel = { look: null, frame: null, problem: null, before: null }

function Desk({ parts }: { readonly parts: InvoicesPageParts }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useT('finance-desk')
  const locale = useLocale()
  const f = useT('finance')
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)
  const prefix = pathname.replace(/\/finance\/invoices\/?$/, '')
  const companyId = session.company?.id ?? null
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const receivablesCan = useMemo(() => receivablesCanOf(session.permissions), [session.permissions])
  const remind = receivablesCan.approve
  const address = useMemo(() => deskAddressOf(params), [params])
  const go = useCallback((next: Readonly<Record<string, string | null>>) => router.replace(`${pathname}${withParams(params?.toString() ?? '', next)}`, { scroll: false }), [router, pathname, params])

  const [work, setWork] = useState<Work | null>(null)
  const [presses, setPresses] = useState<Press[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [numbers, setNumbers] = useState<MoneyNumbers | null>(null)
  const [owing, setOwing] = useState<{ rows: AgeingRow[] | null; problem: string | null }>({ rows: null, problem: null })
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NO_TICKS)
  const [panel, setPanel] = useState<PanelModel>(NO_PANEL)
  const [side, setSide] = useState<Side | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [sideProblem, setSideProblem] = useState<Phrase | null>(null)
  const [notice, setNotice] = useState<{ tone: 'danger' | 'warning' | 'info'; words: Phrase; list?: readonly string[] } | null>(null)
  /** Not sent: their company's link to the tax office does not work now. */
  const [heldBack, setHeldBack] = useState<readonly { readonly item: InvoiceAsk['items'][number]; readonly name: string }[] | null>(null)
  const [anyway, setAnyway] = useState<{ warnings: OverrideWarning[]; words: string; run: (override: OverrideInput) => void } | null>(null)
  const [statement, setStatement] = useState<StatementState | null>(null)
  const [papers, setPapers] = useState<PapersModel>({ q: '', found: null, problem: null, order: null, papers: null, papersProblem: null, busy: null })

  // ── reading ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const turn = useRef(0)
  const read = useCallback(async () => {
    if (!companyId || !can.viewInvoices) return
    const mine = ++turn.current
    getMoneyNumbers(api, companyId).then((value) => mine === turn.current && setNumbers(value)).catch(() => undefined)
    if (receivablesCan.view) getAgeing(api, { companyId, limit: 200 }).then((value) => mine === turn.current && setOwing({ rows: value.customers, problem: null })).catch((error: unknown) => mine === turn.current && setOwing((now) => ({ rows: now.rows, problem: now.rows ? null : readProblem(error) })))
    try {
      const [waits, asked] = await Promise.all([getWork(api, companyId), listPresses(api, companyId)])
      if (mine !== turn.current) return
      setWork(waits)
      setPresses(asked)
      setProblem(null)
    } catch (error) {
      if (mine === turn.current) setProblem(readProblem(error))
    }
  }, [api, companyId, can.viewInvoices, receivablesCan.view])
  useEffect(() => void read(), [read])
  const reread = useCoalesced(() => void read(), 700)
  useLive(
    (change) => {
      if (/^(invoice|payment|money_press|payment_notice|shipment|ddt|reminder|payment_reminder|deposit)[._]/.test(change.type)) reread()
    },
    () => reread(),
  )

  const groups = useMemo(() => (work ? groupsOf(work, presses) : null), [work, presses])
  const tab = can.price || address.tab !== null ? tabShown(address, work, groups ?? []) : 'todo'
  // Nothing waits: the page opens with who has not paid.
  useEffect(() => {
    if (address.tab === null && tab === 'unpaid' && can.price) go({ tab: 'unpaid' })
  }, [address.tab, tab, can.price, go])
  // The first row stands open where there is room for it; a row that is gone leaves the side empty.
  const picked: Row | null = groups && tab === 'todo' ? rowOf(groups, address.pick) : null
  const noPrices = useNoPrices(picked?.row.party.id, picked?.row.companyId)
  const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
  useEffect(() => {
    if (tab !== 'todo' || !groups || picked || address.q || !wide) return
    const first = groups.filter((group) => group.kind !== 'press').flatMap((group) => group.rows)[0]
    if (first && (address.pick === null || rowOf(groups, address.pick) === null)) go({ pick: first.key })
  }, [tab, groups, picked, address.q, address.pick, wide, go])
  // What the keyboard stood on is gone (the pressed button, a row that went out): it goes on at the row that stands open now, else at the
  // first of the list. A person with a mouse is never moved.
  const placeLost = useRef(false)
  const stoodOn = useRef<Element | null>(null)
  useEffect(() => {
    const stands = (event: FocusEvent) => (stoodOn.current = event.target instanceof Element && event.target.closest('.fw-ivd-list') ? event.target : null)
    const mouse = () => (stoodOn.current = null)
    document.addEventListener('focusin', stands)
    document.addEventListener('pointerdown', mouse)
    return () => {
      document.removeEventListener('focusin', stands)
      document.removeEventListener('pointerdown', mouse)
    }
  }, [])
  useEffect(() => {
    if (busy || !(placeLost.current || (stoodOn.current && !stoodOn.current.isConnected))) return
    const list = document.querySelector('.fw-ivd-list')
    const next = list?.querySelector<HTMLElement>('.is-current .nds-prow-action, .is-current.nds-prow-action') ?? list?.querySelector<HTMLElement>('button, a')
    if (!next) return
    placeLost.current = false
    if (document.activeElement === document.body) next.focus()
  }, [busy, groups, picked])
  // "Invoice shipped goods for N" of the orders list: those goods are ticked.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !work?.goods || address.ddts.length === 0) return
    started.current = true
    const keys = work.goods.rows.filter((row) => row.ddtId && address.ddts.includes(row.ddtId)).map((row) => row.key)
    if (keys.length > 1) setTicked(new Set(keys))
    go({ new: null, ddts: null, party: null, pick: keys[0] ?? null })
  }, [work, address.ddts, go])

  // ── the side ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const goodsPicked: Goods | null = picked?.kind === 'goods' ? goodsOf(picked.row) : picked?.kind === 'draft' ? { invoiceId: picked.row.id, version: picked.row.version } : null
  const goodsKey = goodsPicked && can.manageInvoices ? JSON.stringify(goodsPicked) : null
  const look = useCallback(async () => {
    if (!goodsKey) return setPanel(NO_PANEL)
    setPanel(NO_PANEL)
    setSideProblem(null)
    const asked = JSON.parse(goodsKey) as Goods
    try {
      const { version: _seen, ...goods } = asked
      const seen = await lookBefore(api, goods)
      const frame = seen.paper ? await getPaperFrame(api, seen.companyId, seen.paper.lookId).catch(() => null) : null
      if (asking.current === goodsKey) setPanel({ look: seen, frame, problem: null, before: beforeOf(seen) })
    } catch (error) {
      if (asking.current !== goodsKey) return
      const at = failedAt(error)
      const missing = namedProblems(error)
      if (missing.length > 0) return setPanel({ ...NO_PANEL, missing })
      setPanel({ ...NO_PANEL, problem: at?.includes('PRICE_TO_FOLLOW') ? 'check.OTHER' : at ? writeProblem(error).key : readProblem(error) })
    }
  }, [api, goodsKey])
  const asking = useRef<string | null>(null)
  asking.current = goodsKey
  useEffect(() => void look(), [look])
  // An invoice went out and took its number: the open one gets the next, and what a person typed beside it stays.
  const going = presses.filter((press) => press.kind === 'INVOICE_SEND' && press.status === 'WAITING').length
  const wereGoing = useRef(0)
  useEffect(() => {
    const went = going < wereGoing.current
    wereGoing.current = going
    if (!went || !goodsKey) return
    const { version: _seen, ...goods } = JSON.parse(goodsKey) as Goods
    lookBefore(api, goods)
      .then((seen) => asking.current === goodsKey && setPanel((now) => (now.look ? { ...now, look: seen } : now)))
      .catch(() => undefined)
  }, [api, going, goodsKey])

  const sideKey = picked && (picked.kind === 'late' || picked.kind === 'unsent') ? picked.key : null
  const reminderId = picked?.kind === 'late' ? (picked.row.reminder?.id ?? null) : null
  const unsentId = picked?.kind === 'unsent' ? picked.row.recordId : null
  useEffect(() => {
    setSideProblem(null)
    if (!sideKey) return setSide(null)
    let gone = false
    setSide({ ...EMPTY_SIDE(sideKey), reading: true })
    const settle = (next: Partial<Side>) => !gone && setSide((now) => (now?.key === sideKey ? { ...now, ...next, reading: false } : now))
    if (unsentId) getMailState(api, unsentId).then((mail) => settle({ mail })).catch(() => settle({}))
    else if (reminderId)
      getReminder(api, reminderId)
        .then((reminder) => settle({ reminder, text: reminder.text ? { subject: reminder.text.subject ?? '', body: reminder.text.body ?? '' } : null }))
        .catch(() => settle({}))
    else settle({})
    return () => {
      gone = true
    }
  }, [api, sideKey, reminderId, unsentId])

  // ── pressing ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const undo = useCallback(
    (going: readonly Press[]) => async (key: string) => {
      const answer = await undoPresses(api, going.map((press) => press.id), key)
      if (answer.refused.length > 0) {
        const done = answer.refused.filter((row) => row.code === 'ACTED')
        setNotice({ tone: 'warning', words: done.length > 0 ? { key: 'undo.done', params: { count: done.length, numbers: done.map((row) => row.number).filter(Boolean).join(', ') || '—' } } : { key: 'undo.gone' } })
        if (answer.takenBack === 0) return 'said' as const
      }
      return undefined
    },
    [api],
  )
  /** What a press answered: the way back at the foot for what goes, and why for what does not. */
  const settled = useCallback(
    (asked: Asked, names: readonly string[], several = asked.results.length > 1): boolean => {
      const { going, refused } = answerOf(asked)
      if (going.length > 0) {
        const said = saidOf(going)
        doneWithUndo({ message: t(said.key, said.params), undo: undo(going), seconds: asked.waitSeconds, undone: t(going[0]!.kind === 'REMINDER_SEND' ? 'undo.saidReminder' : 'undo.said'), onAnswer: () => void read() })
      }
      if (refused.length > 0 && (going.length > 0 || several)) {
        const words = refused.map((row) => {
          const why = pressProblemOf(row.problems[0]!)
          return `${names[row.index] ?? ''}: ${why.from === 'finance' ? f(why.key, why.params) : t(why.key)}`
        })
        setNotice({ tone: 'warning', words: { key: 'notice.some', params: { count: refused.length } }, list: words })
      }
      return refused.length === 0
    },
    [doneWithUndo, f, read, t, undo],
  )
  const act = useCallback(
    async (name: string, run: () => Promise<void>) => {
      if (busy) return
      setBusy(name)
      setSideProblem(null)
      try {
        await run()
      } catch (error) {
        if (isStepUpCancelled(error)) return
        const words = writeProblem(error)
        setSideProblem({ key: `finance:${words.key}`, params: words.params })
        if (words.reload) void read()
      } finally {
        setBusy(null)
      }
    },
    [busy, read],
  )

  const invoiceAndSend = (override?: OverrideInput) =>
    act('go', async () => {
      const { before, look: seen } = panel
      if (!goodsPicked || !before || !seen) return
      const key = newIdempotencyKey()
      await ensureFresh('stepUp.sentence.issue')
      const asked = await guard('stepUp.sentence.issue', () => askInvoices(api, { items: [{ ...goodsPicked, seenDay: seen.issueDate, ...(before.mail && before.contactId ? { contactId: before.contactId } : {}), ...(seen.grossTotal === undefined ? {} : { seen: { gross: seen.grossTotal } }) }], mail: before.mail && seen.mail.contacts.length > 0, ...saidOfTaxOffice(before), ...(before.message ? { message: before.message } : {}), ...(override ? { override } : {}) }, key))
      setAnyway(null)
      const row = asked.results[0]!
      if (!row.press) {
        const warnings = warningsOf(row.problems)
        if (warnings) return setAnyway({ warnings, words: t('go.send'), run: (reason) => void invoiceAndSend(reason) })
        const why = pressProblemOf(row.problems[0] ?? { code: 'OTHER', path: '', message: '' })
        setSideProblem({ key: why.from === 'finance' ? `finance:${why.key}` : why.key, params: why.params })
        return void look()
      }
      settled(asked, [seen.party.name])
      go({ pick: null })
      await read()
      placeLost.current = true
    })

  /** One reminder, with the person's own words; what may be passed asks why, in the same window as an invoice's. */
  const sendReminder = (customer: string, override?: OverrideInput) =>
    act('remind', async () => {
      if (!side?.reminder) return
      const mine = side.text && (side.text.body !== side.reminder.text?.body || side.text.subject !== side.reminder.text?.subject) ? side.text : null
      const asked = await askReminders(api, [{ id: side.reminder.id, version: side.reminder.version, ...(mine ? { body: mine.body, ...(mine.subject ? { subject: mine.subject } : {}) } : {}) }], newIdempotencyKey(), override)
      setAnyway(null)
      const problems = asked.results[0]!.problems
      const warnings = warningsOf(problems)
      if (warnings) return setAnyway({ warnings: warnings.map(({ code }) => ({ code, words: t(holdKey(code)) })), words: t('late.send'), run: (reason) => void sendReminder(customer, reason) })
      if (!settled(asked, [customer]) && problems[0]) {
        const why = pressProblemOf(problems[0])
        setSideProblem({ key: why.from === 'finance' ? `finance:${why.key}` : why.key, params: why.params })
      }
      await read()
    })

  const sendTicked = () =>
    act('ticked', async () => {
      const rows = (groups ?? []).flatMap((group) => group.rows).filter((row) => ticked.has(row.key))
      const { invoices, reminders } = picksOf(rows)
      const names = invoices.map((goods) => rows.find((row) => row.kind === 'goods' && (goods.ddtIds ? row.row.ddtId !== null && goods.ddtIds.includes(row.row.ddtId) : row.row.shipmentId === goods.shipmentId))).map((row) => (row?.kind === 'goods' ? row.row.party.name : ''))
      const [forInvoices, forReminders] = [newIdempotencyKey(), newIdempotencyKey()]
      if (invoices.length > 0) {
        await ensureFresh('stepUp.sentence.issue')
        const asked = await guard('stepUp.sentence.issue', () => askInvoices(api, { items: invoices, mail: true }, forInvoices))
        // Those whose company has a link that does not work now: a person may send them to the customer only.
        const held = answerOf(asked).refused.filter((row) => heldByLink(row.problems)).map((row) => ({ item: invoices[row.index]!, name: names[row.index] ?? '' }))
        settled(asked, names, true)
        setHeldBack(held.length > 0 ? held : null)
      }
      if (reminders.length > 0) settled(await askReminders(api, reminders, forReminders), reminders.map((reminder) => rows.find((row) => row.kind === 'late' && row.row.reminder?.id === reminder.id)).map((row) => (row?.kind === 'late' ? row.row.party.name : '')))
      setTicked(NO_TICKS)
      await read()
    })

  /** "To the customer only": a person's own word for the invoices the link stopped, written down by the server. */
  const sendCustomerOnly = () =>
    act('customerOnly', async () => {
      if (!heldBack) return
      const key = newIdempotencyKey()
      await ensureFresh('stepUp.sentence.issue')
      const asked = await guard('stepUp.sentence.issue', () => askInvoices(api, { items: heldBack.map((row) => row.item), mail: true, taxOffice: false }, key))
      setNotice(null)
      setHeldBack(null)
      settled(asked, heldBack.map((row) => row.name), true)
      await read()
    })

  const openDraft = () =>
    act('open', async () => {
      if (!goodsPicked) return
      const key = newIdempotencyKey()
      const invoice = goodsPicked.ddtIds ? (await invoiceFromDdts(api, { ddtIds: [...goodsPicked.ddtIds] }, key)).invoice : (await invoiceFromShipment(api, goodsPicked.shipmentId!, key, goodsPicked.salesOrderId)).invoice
      router.push(`${prefix}/finance/invoices/${invoice.id}`)
    })

  const link = async (invoiceId: string): Promise<string> => side?.link ?? (await paperLink(api, invoiceId)).url
  const keepLink = (url: string) => setSide((now) => (now ? { ...now, link: url } : now))
  const savePdf = async (invoiceId: string) => {
    const invoice = await getInvoice(api, invoiceId)
    if (!invoice.pdfFileId) return setSideProblem({ key: 'mail.why.NO_PAPER' })
    const { download } = await downloadLink(api, invoice.pdfFileId)
    window.open(storeUrl(download.url), '_blank', 'noopener')
  }

  /** The e-invoice file for the bookkeeper; it is made with the number, and once more here when it is still missing. */
  const saveFile = async (invoiceId: string) => {
    const invoice = await getInvoice(api, invoiceId)
    if (!invoice.xmlFileId) return setSideProblem({ key: 'notSent.noFile' })
    const { download } = await downloadLink(api, invoice.xmlFileId)
    window.open(storeUrl(download.url), '_blank', 'noopener')
  }

  // ── the papers of an order ───────────────────────────────────────────────────────────────────────────────────────
  const openOrder = useCallback(
    (order: NonNullable<PapersModel['order']>) => {
      setPapers((now) => ({ ...now, order, papers: null, papersProblem: null }))
      readOrderFiles(api, order.id)
        .then((answer) => {
          const all = answer.groups.flatMap((group) => group.files.map((file): OrderPaper => ({ id: file.id, name: file.name, at: file.at, group: locale === 'it' ? group.words.it : group.words.en, invoiceId: file.from.type === 'Invoice' ? file.from.id : null })))
          setPapers((now) => (now.order?.id === order.id ? { ...now, papers: all.sort((a, b) => a.at.localeCompare(b.at)) } : now))
        })
        .catch((error: unknown) => setPapers((now) => (now.order?.id === order.id ? { ...now, papersProblem: readProblem(error) } : now)))
    },
    [api, locale],
  )
  useEffect(() => {
    if (!companyId || address.q.length < 2) return
    const stop = new AbortController()
    setPapers({ q: address.q, found: null, problem: null, order: null, papers: null, papersProblem: null, busy: null })
    findPapers(api, companyId, address.q, stop.signal)
      .then((found) => {
        setPapers((now) => ({ ...now, found }))
        const exact = found.orders.find((order) => order.number.toLowerCase() === address.q.toLowerCase())
        if (exact ?? found.orders[0]) openOrder(exact ?? found.orders[0]!)
      })
      .catch((error: unknown) => !stop.signal.aborted && setPapers((now) => ({ ...now, problem: readProblem(error) })))
    return () => stop.abort()
  }, [api, companyId, address.q, openOrder])
  const onPaper = (name: string, run: () => Promise<void>) => {
    setPapers((now) => ({ ...now, busy: name }))
    void run()
      .catch((error: unknown) => setNotice({ tone: 'danger', words: { key: `finance:${readProblem(error)}` } }))
      .finally(() => setPapers((now) => ({ ...now, busy: null })))
  }
  const openPaper = (paper: OrderPaper, mode: 'preview' | 'download') =>
    onPaper(paper.id, async () => {
      if (!papers.order) return
      const opened = await openOrderFile(api, papers.order.id, paper.id, mode)
      window.open(storeUrl(opened.url), '_blank', 'noopener')
    })

  // ── what the page shows ──────────────────────────────────────────────────────────────────────────────────────────
  if (!can.viewInvoices)
    return (
      <div className="fw-fin">
        <PageRefused />
      </div>
    )
  const tickable = (row: Row): boolean => mayTick(row, { issueInvoices: can.issueInvoices, manageInvoices: can.manageInvoices, remind })
  const tickedRows = (groups ?? []).flatMap((group) => group.rows).filter((row) => ticked.has(row.key))
  const picks = picksOf(tickedRows)
  const lateWithout = work?.late && companyId && !work.remindersOn.includes(companyId) ? work.late.count : 0
  const invoiceHref = (id: string, tail = '') => `${prefix}/finance/invoices/${id}${tail}`
  const receivablesHref = `${prefix}/finance/receivables`
  const close = () => go({ pick: 'none' })

  // Money that came in: written here, on the page where it is asked; the customer's "I paid" is answered with it.
  const cameIn = useCameIn({ onBooked: () => read() })

  const drawSide = () => {
    if (!picked) return null
    switch (picked.kind) {
      case 'goods':
      case 'draft': {
        const draft = picked.kind === 'draft' ? picked.row : null
        const more: MenuItemDef[] = [
          ...(draft ? [] : [{ id: 'draft', label: t('more.keepDraft'), onSelect: () => void openDraft() }]),
          ...(picked.row.orders[0] && can.viewOrders ? [{ id: 'order', label: t('more.order', { number: picked.row.orders[0].number }), href: `${prefix}/sales/orders/${picked.row.orders[0].id}` }] : []),
          ...(can.viewParties ? [{ id: 'party', label: t('more.customer', { name: picked.row.party.name }), href: `${prefix}/sales/customers/${picked.row.party.id}` }] : []),
        ]
        if (picked.kind === 'goods' && picked.row.noPrice) return <NoPricePanel row={picked.row} href={picked.row.orders[0] ? `${prefix}/sales/orders/${picked.row.orders[0].id}` : null} onClose={close} />
        if (!can.manageInvoices) return <WaitsForFinance name={picked.row.party.name} href={draft ? invoiceHref(draft.id) : null} onClose={close} />
        return (
          <InvoicePanel
            model={panel}
            noPrices={noPrices}
            busy={busy !== null}
            mayIssue={can.issueInvoices}
            problem={sideProblem}
            openHref={draft ? invoiceHref(draft.id) : null}
            more={more}
            linkOf={(fix) => fixLink(fix, { prefix, partyId: picked.row.party.id, companyId: picked.row.companyId, draft: draft ? invoiceHref(draft.id) : null, can })}
            lookHref={held.has('documents.view') && held.has('documents.templates.manage') ? `${prefix}/admin/documents?view=looks&company=${picked.row.companyId}` : null}
            onBefore={(before: Before) => setPanel((now) => ({ ...now, before }))}
            onGo={() => void invoiceAndSend()}
            onOpen={() => void openDraft()}
            onRetry={() => void look()}
            onClose={close}
          />
        )
      }
      case 'late': {
        const row = picked.row
        return (
          <LatePanel
            row={row}
            noPrices={noPrices}
            abroad={sellsAbroad(session.company)}
            reminder={side?.reminder ?? null}
            reading={side?.reading ?? true}
            text={side?.text ?? null}
            busy={busy !== null}
            problem={sideProblem}
            mayRemind={remind}
            mayWrite={receivablesCan.manage}
            asOf={work?.asOf}
            off={!!work && !work.remindersOn.includes(row.companyId)}
            invoiceHref={invoiceHref(row.id)}
            onMoney={can.recordPayments ? () => cameIn.open({ customer: { id: row.party.id, name: row.party.name, companyId: row.companyId }, invoiceId: row.id }) : null}
            more={[
              { id: 'list', label: t('owing.send'), onSelect: () => openStatement({ companyId: row.companyId, partyId: row.party.id, currency: row.currency }) },
              { id: 'stop', label: t('more.stop'), href: receivablesHref },
            ]}
            onText={(text) => setSide((now) => (now ? { ...now, text } : now))}
            onSend={() => void sendReminder(row.party.name)}
            onWrite={() =>
              void act('write', async () => {
                try {
                  await prepareReminder(api, { companyId: row.companyId, partyId: row.party.id, invoiceIds: [row.id] }, newIdempotencyKey())
                } catch (error) {
                  const why = failedAt(error)
                  if (!why?.startsWith('reminder/')) throw error
                  setSideProblem({ key: pressProblemOf({ code: why.slice('reminder/'.length), path: why, message: '' }).key })
                }
                await read()
              })
            }
            onClose={close}
          />
        )
      }
      case 'said': {
        const row = picked.row
        return (
          <SaidPanel
            key={row.id}
            row={row}
            busy={busy !== null}
            problem={sideProblem}
            mayAnswer={can.recordPayments}
            onMoney={can.recordPayments ? () => cameIn.open({ customer: { id: row.party.id, name: row.party.name, companyId: row.companyId }, amount: row.amount ?? null, day: row.paidOn, noticeId: row.id }) : null}
            orderHref={can.viewOrders ? `${prefix}/sales/orders/${row.order.id}?tab=money` : null}
            onAnswer={(state, words) =>
              void act('answer', async () => {
                await answerNotice(api, { id: row.id, version: row.version, orderId: row.order.id }, state, words.trim() || null, newIdempotencyKey())
                go({ pick: null })
                await read()
              })
            }
            onClose={close}
          />
        )
      }
      case 'deposit':
        return (
          <PanelFrame title={[picked.row.order?.number, picked.row.party.name].filter(Boolean).join(' · ')} line={null} onClose={close}>
            <InvoiceWaits key={picked.row.depositRequestId} wait={picked.row} onDone={() => void read()} />
            {picked.row.order && can.viewOrders && (
              <a className="fw-fin-link" href={`${prefix}/sales/orders/${picked.row.order.id}?tab=money`}>
                {t('deposit.order')}
              </a>
            )}
          </PanelFrame>
        )
      case 'free': {
        const row = picked.row
        return (
          <FreePanel
            key={row.depositRequestId}
            row={row}
            busy={busy !== null}
            problem={sideProblem}
            href={can.viewOrders ? `${prefix}/sales/orders/${row.order.id}?tab=money` : null}
            onFree={
              row.mayFree
                ? () =>
                    void act('free', async () => {
                      try {
                        await freeDeposit(api, row.depositRequestId, newIdempotencyKey())
                      } catch (error) {
                        const why = freeStopOf(error)
                        if (!why) throw error
                        return setSideProblem(why)
                      }
                      setNotice({ tone: 'info', words: { key: 'free.done', params: { customer: row.party.name } } })
                      go({ pick: null })
                      await read()
                      placeLost.current = true
                    })
                : null
            }
            onClose={close}
          />
        )
      }
      case 'vat':
        return (
          <VatPanel row={picked.row} href={`${prefix}/sales/orders/${picked.row.order.id}?tab=money`} onClose={close}>
            <VatCheck vat={picked.row} onDone={() => void read()} />
          </VatPanel>
        )
      case 'refused':
        return <RefusedPanel row={picked.row} href={invoiceHref(picked.row.id, '?tab=sdi')} onClose={close} />
      case 'notSent': {
        const row = picked.row
        const same = (work?.notSent?.rows ?? []).filter((other) => other.id !== row.id && other.why === 'NO_LINK').map((other) => other.id)
        return (
          <NotSentPanel
            row={row}
            others={row.why === 'NO_LINK' ? same.length : 0}
            busy={busy !== null}
            problem={sideProblem}
            mayIssue={can.issueInvoices}
            mayManage={can.manageInvoices}
            href={invoiceHref(row.id)}
            onSend={() =>
              void act('tax', async () => {
                const key = newIdempotencyKey()
                await ensureFresh('stepUp.sentence.sdi')
                await guard('stepUp.sentence.sdi', () => sendNow(api, row.id, key))
                go({ pick: null })
                await read()
              })
            }
            onElsewhere={(all) =>
              void act('elsewhere', async () => {
                const ids = all ? [row.id, ...same] : [row.id]
                await saySentElsewhere(api, ids, true, newIdempotencyKey())
                doneWithUndo({ message: t('notSent.said', { count: ids.length, number: row.number ?? '—' }), undo: async (key) => saySentElsewhere(api, ids, false, key), onAnswer: () => void read() })
                go({ pick: null })
                await read()
              })
            }
            onFile={() => void act('file', () => saveFile(row.id))}
            onClose={close}
          />
        )
      }
      case 'unsent': {
        const row = picked.row
        return (
          <UnsentPanel
            press={row}
            noPrices={noPrices}
            mail={side?.mail ?? null}
            link={side?.link ?? null}
            busy={busy}
            problem={sideProblem}
            invoiceHref={invoiceHref(row.recordId)}
            onSend={(contactId) =>
              void act('send', async () => {
                await mailInvoice(api, row.recordId, { contactId }, newIdempotencyKey())
                await read()
              })
            }
            onCopy={() =>
              void act('copy', async () => {
                const url = await link(row.recordId)
                await navigator.clipboard.writeText(url)
                keepLink(url)
              })
            }
            onDownload={() => void act('download', () => savePdf(row.recordId))}
            whatsApp={() =>
              void act('whatsapp', async () => {
                const url = await link(row.recordId)
                keepLink(url)
                window.open(waLink(side?.mail?.phone, t('unsent.message', { number: row.number ?? '—', link: url })), '_blank', 'noopener')
              })
            }
            onClose={close}
          />
        )
      }
      case 'press':
        return null
    }
  }

  const openStatement = (ref: { companyId: string; partyId: string; currency: string | null }) => {
    const period = { from: null, to: null }
    setStatement({ ref, period, value: null, problem: null, sending: true })
    getStatement(api, ref.partyId, { companyId: ref.companyId, currency: ref.currency })
      .then((value) => setStatement((now) => (now ? { ...now, value } : now)))
      .catch((error: unknown) => setStatement((now) => (now ? { ...now, problem: readProblem(error) } : now)))
  }

  return (
    <>
      <DeskView
        model={{
          prefix,
          numbers,
          tab,
          byCustomer: address.byCustomer && receivablesCan.view,
          groups,
          problem: work ? null : problem,
          waiting: waitingCount(groups ?? []),
          notPaid: numbers?.owed?.invoices ?? null,
          pick: picked?.key ?? null,
          ticked: new Set(tickedRows.map((row) => row.key)),
          picks: { invoices: picks.invoices.length, reminders: picks.reminders.length },
          mayPrice: can.price,
          mayManage: can.manageInvoices,
          remindersOff: lateWithout > 0 ? lateWithout : null,
          remindHref: held.has('receivables.reminders.switch') ? `${prefix}/finance/settings?topic=reminders` : null,
          busy: busy !== null,
          q: address.q.length >= 2 ? address.q : '',
          notice,
          undoing: null,
        }}
        tickable={tickable}
        side={drawSide()}
        banner={parts.banner}
        newMenu={parts.newMenu}
        more={parts.more}
        list={
          tab === 'unpaid' && address.byCustomer && receivablesCan.view ? (
            <OwingList
              rows={owing.rows}
              problem={owing.problem}
              mayPrice={can.price}
              onRetry={() => void read()}
              onSendList={(row) => openStatement(rowStatement(row))}
              menuOf={(row) => [
                ...(can.viewParties ? [{ id: 'party', label: t('more.customer', { name: row.customer.name }), href: `${prefix}/sales/customers/${row.customer.id}` }] : []),
                { id: 'stop', label: t('more.stop'), href: receivablesHref },
                { id: 'limit', label: t('more.limit'), href: receivablesHref },
              ]}
            />
          ) : (
            parts.list(tab === 'todo' ? 'all' : tab)
          )
        }
        papers={
          <PapersView
            model={papers}
            mayMail={can.email && can.price}
            invoiceHref={(id) => invoiceHref(id)}
            onOrder={(id) => {
              const order = papers.found?.orders.find((entry) => entry.id === id)
              if (order) openOrder(order)
            }}
            onLook={(paper) => openPaper(paper, 'preview')}
            onSave={(paper) => openPaper(paper, 'download')}
            onMail={(paper) =>
              paper.invoiceId &&
              onPaper(paper.id, async () => {
                const sent = await mailInvoice(api, paper.invoiceId!, {}, newIdempotencyKey())
                setNotice({ tone: 'info', words: { key: 'find.mailed', params: { name: paper.name, to: sent.to.join(', ') } } })
              })
            }
            onAll={() =>
              papers.order &&
              onPaper('zip', async () => {
                const { bytes } = await downloadOrderZip(api, papers.order!.id)
                saveBytes(`${papers.order!.number}-${companyToday()}.zip`, bytes, 'application/zip')
              })
            }
          />
        }
        windows={
          <>
            {parts.windows}
            {cameIn.element}
          </>
        }
        actions={{
          onTab: (next: DeskTab) => go({ tab: next, q: null, by: null, pick: null, f: null, status: null, docType: null }),
          onBy: (customer) => go({ tab: 'unpaid', by: customer ? 'customer' : null }),
          onPick: (key) => go({ tab: 'todo', pick: key }),
          onTick: (key) => setTicked((now) => (now.has(key) ? new Set([...now].filter((entry) => entry !== key)) : new Set([...now, key]))),
          onTickAll: (kind: RowKind, on) => {
            const keys = (groups ?? []).find((group) => group.kind === kind)?.rows.filter(tickable).map((row) => row.key) ?? []
            setTicked((now) => (on ? new Set([...now, ...keys]) : new Set([...now].filter((key) => !keys.includes(key)))))
          },
          onClearTicks: () => setTicked(NO_TICKS),
          onGoTicked: () => void sendTicked(),
          onUndo: (pressId) => {
            const press = presses.find((entry) => entry.id === pressId)
            if (press)
              void act('undo', async () => {
                if ((await undo([press])(newIdempotencyKey())) === undefined) setNotice({ tone: 'info', words: { key: press.kind === 'REMINDER_SEND' ? 'undo.saidReminder' : 'undo.said' } })
                await read()
              })
          },
          onSearch: (q) => go({ q: q || null }),
          onRetry: () => void read(),
          onDismiss: () => {
            setNotice(null)
            setHeldBack(null)
          },
          ...(heldBack ? { onCustomerOnly: () => void sendCustomerOnly() } : {}),
        }}
      />
      {statement && (
        <StatementDialog
          state={statement}
          ids={[]}
          can={receivablesCan}
          prefix={prefix}
          busy={busy !== null}
          onClose={() => setStatement(null)}
          why={<NoPricesWhy partyId={statement.ref.partyId} companyId={statement.ref.companyId} />}
          onRetry={() => openStatement(statement.ref)}
          onSend={async (message) => {
            let sent = false
            await act('statement', async () => {
              const answer = await sendStatement(api, statement.ref.partyId, { companyId: statement.ref.companyId, currency: statement.ref.currency, message })
              sent = true
              setStatement(null)
              setNotice({ tone: 'info', words: { key: 'owing.sent', params: { to: answer.to.join(', ') } } })
            })
            return sent
          }}
        />
      )}
      <DoItAnywayWindow open={anyway !== null} onClose={() => setAnyway(null)} warnings={anyway?.warnings ?? []} act={{ words: anyway?.words ?? '', run: (override) => anyway?.run(override), busy: busy !== null }} />
<StepUpModal open={stepUp.open} title={f('stepUp.title')} sentence={stepUp.sentence ? f(stepUp.sentence) : ''} busy={stepUp.busy} error={stepUp.problem ? f(stepUp.problem) : null} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} confirmLabel={f('stepUp.confirm')} />
    </>
  )
}
