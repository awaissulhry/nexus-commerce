'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override' // owr-s4-ov4a
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow' // owr-s4-ov4a
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { noPricesFor, readersOf } from '../../../../lib/no-prices/model'
import { NoPricesStop } from '../../../../lib/no-prices/NoPrices'
import { useNoPrices } from '../../../../lib/no-prices/use-no-prices'
import { downloadLink } from '../../../../record-panels/api'
import { WithMessages } from '../../../../record-panels/i18n'
import { PaperMailState } from '../../../../record-panels/PaperMailState'
import { useLiveChanges } from '../../../../record-panels/live'
import { RecordCustomFields } from '../../../../record-panels/custom-fields/RecordCustomFields' // B-TH-280
import { storeUrl } from '../../../../record-panels/store'
import type { DocumentSendModel } from '../../../_shared/document-send/model'
import { outsideRefusalOf, parseCc } from '../../../_shared/document-send/model'
// B-W2b-368 (XF1:04): the send dialog's fix for the MTM_* line checks (the rider profile).
import { quoteUnits } from '../../../_shared/document-send/fix-tab/mtm/api'
import { isMtmCode, MTM_FIX_NAMESPACE } from '../../../_shared/document-send/fix-tab/mtm/model'
// B-W2b-432 (PLT-131): the send panel's language (the contact's preselected) and message template.
import { useSendParts } from '../../../_shared/document-send/template/use-send-parts'
import { MTM_PERMISSIONS } from '../../mtm/model'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import {
  addLine,
  editLine,
  findStyles,
  getParty,
  getQuote,
  getStyle,
  listApprovals,
  listVersions,
  makeOrderFromQuote,
  previewBytes,
  previewHref,
  removeLine,
  sendCheck,
  sendQuote,
  setCost,
  updateQuote,
  type QuoteDetail,
  type StyleDetail,
} from '../api'
import { listPaymentTerms, type PaymentTermsRow } from '../../customers/terms/api'
import { useDuplicate } from '../duplicate/use-duplicate'
import { abilitiesOf, cellsLeft, grainsOf, gridValueOf, laidOver, lineWrites, parsePrice, companyToday, tabOf, typedCells, type QuoteTab } from '../model'
import { offerPrices, quoteWithoutVat } from '../without-vat'
import { readProblem, writeProblem } from '../problems'
import type { ComposerState, Loaded, QuoteDialog, QuoteNotice, QuoteRecordViewModel, SaveState } from './record-model'
import { useNoOrder } from './NoOrder'
import { useTheirAnswer } from './TheirAnswer'
import { pdfNeedsKey, sendItems, type SendWays } from './send-model'
import { nothingToChoose } from './missing/model'
import { useMissingData } from './missing/use-missing-data'
import { QUOTE_ACTS } from './acts' // F-CQ-204: the quote's own acts, one place (the lists open the same windows)
import { QuoteRecordView } from './view/QuoteRecordView'
import { QuoteProofs } from './proofs/QuoteProofs'
// ---- B-TH-257: the docked thread on the quote (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { NEW_NS } from '../../../products/styles/new/model'
import { useNewProduct } from '../../../products/styles/new/use-new-product'
// B-W2b-316: the quote record's W2b parts (warnings, table view, paste, fill by curve, line drawer, target price, terms in
// depth, compare versions, the deposit's pay-online page) fill the view's slots.
import { useQuoteDepth } from './lines-depth/use-depth'
// B-W2b-343: prices on screen (Pricing by line, a block's discount and price by size; the drawer's waterfall is a drawer section).
import { usePriceDepth } from './price-depth/use-price-depth'
import { Alone } from '../../../../lib/alone/Alone'

const SAVE_DELAY_MS = 700
const NO_COMPOSER: ComposerState = { query: '', results: null, problem: null, chosen: null, picked: [] }

/**
 * `/w/<company>/sales/quotes/<id>` (SCR-035): loads the quote (quotes.view; the API checks the company and customer and
 * drops the money the person's grains do not reach), its styles, versions, approval rounds and customer, and does what
 * the view asks — one write at a time, each with the quote's version as read (a 409 reads it again and says so, never
 * overwrites). A typed size grid is saved shortly after the typing stops, block by block: a colourway that gets pieces
 * becomes a line, a line left with none is removed. Live: the quote's events read it again; with unsaved work the page
 * says it changed instead. Sending is the shared send dialog (SCR-037).
 */
export function QuoteRecord({ quoteId }: { quoteId: string }) {
  return (
    <WithMessages namespaces={['sales', 'send', 'records', /* B-W2b-368 */ MTM_FIX_NAMESPACE, 'products', NEW_NS]}>
      <QuoteRecordContainer quoteId={quoteId} />
    </WithMessages>
  )
}

function QuoteRecordContainer({ quoteId }: { quoteId: string }) {
  const t = useT('sales')
  const fixT = useT(MTM_FIX_NAMESPACE) // B-W2b-368
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  // B-TH-257: the five tabs; an old address lands on the tab it merged into (Activity → Lines with the thread opened by the frame).
  const tab = tabOf(params?.get('tab'))
  const prefix = pathname.replace(/\/sales\/quotes\/[^/]+\/?$/, '')
  const grains = useMemo(() => grainsOf(session.permissions), [session.permissions])
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const companyId = session.company?.id ?? null

  const [quote, setQuote] = useState<Loaded<QuoteDetail>>({ status: 'loading' })
  const quoteRef = useRef<QuoteDetail | null>(null)
  const [styles, setStyles] = useState<Record<string, StyleDetail | null>>({})
  const [drafts, setDrafts] = useState<Record<string, Record<string, Record<string, number>>>>({})
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const [pending, setPending] = useState<Record<string, string[]>>({})
  const [prices, setPrices] = useState<Record<string, string>>({})
  const pricesRef = useRef(prices)
  pricesRef.current = prices
  const [save, setSave] = useState<SaveState>({ state: 'idle', at: null })
  const [composer, setComposer] = useState<ComposerState>(NO_COMPOSER)
  const [versions, setVersions] = useState<QuoteRecordViewModel['versions']>({ items: null, people: {}, problem: null })
  const [approvals, setApprovals] = useState<QuoteRecordViewModel['approvals']>({ items: null, problem: null })
  const [party, setParty] = useState<QuoteRecordViewModel['party']>({ value: null, problem: null })
  const [previewLanguage, setPreviewLanguage] = useState<'it' | 'en'>('it')
  const [doc, setDoc] = useState<QuoteRecordViewModel['document']>({ src: null, openHref: null, problem: null, frozen: false })
  const [send, setSend] = useState<DocumentSendModel | null>(null)
  // owr-s4-ov4a (BLOCKS A21, A41): the send's stops this person may pass, asked with a reason ("Do it anyway…").
  const [sendAnyway, setSendAnyway] = useState<OverrideWarning[] | null>(null)
  // owr-s4-ov4b (BLOCKS A20): a typed line's stops ("Add this size / colour to the style and go on"), asked with a reason.
  const [lineAnyway, setLineAnyway] = useState<{ readonly warnings: OverrideWarning[]; readonly run: (override: OverrideInput) => Promise<void> } | null>(null)
  // owr-s2-ov3 (BLOCKS A16, A17): "Make the order now" — a customer on hold, a PO number still to follow — asked with a reason.
  const [makeAnyway, setMakeAnyway] = useState<OverrideWarning[] | null>(null)
  const flushRef = useRef<(styleId: string) => Promise<unknown>>(async () => undefined)
  const [dialog, setDialog] = useState<QuoteDialog | null>(null)
  const [costOpen, setCostOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<QuoteNotice | null>(null)
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const inFlight = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const tabHref = useCallback((next: QuoteTab) => `${prefix}/sales/quotes/${quoteId}?tab=${next}`, [prefix, quoteId])
  // B-W2b-432: the send panel's language and message template (while the send dialog is open); the preview follows the
  // language on screen (the same version re-rendered), Send waits while it is not the quote's own.
  const sendQuoteValue = send && quote.status === 'ready' ? quote.value : null
  const sendParts = useSendParts(
    api,
    sendQuoteValue && send
      ? { recordType: 'Quote', recordId: sendQuoteValue.id, partyId: sendQuoteValue.partyId, contactId: sendQuoteValue.contactId, companyId: sendQuoteValue.companyId, documentLanguage: send.language, message: send.fields.message, permissions: session.permissions, fix: { label: t('check.fix'), href: tabHref('terms') } }
      : null,
    (body) => setSend((current) => (current ? { ...current, fields: { ...current.fields, message: body } } : current)),
  )
  const sendShown = useRef<'it' | 'en' | null>(null)
  useEffect(() => {
    const current = quoteRef.current
    const language = sendParts.language
    if (!current || !language) {
      sendShown.current = null
      return
    }
    // The dialog opened with the quote's own language (openSend): what the preview shows first.
    if (sendShown.current === null) sendShown.current = current.current.language === 'en' ? 'en' : 'it'
    if (sendShown.current === language) return
    sendShown.current = language
    let live = true
    setSend((model) => (model ? { ...model, preview: { ...model.preview, src: null, problem: null, openHref: previewHref(current.id, language) } } : model))
    previewBytes(api, current.id, language)
      .then((bytes) => live && setSend((model) => (model ? { ...model, preview: { ...model.preview, src: bytes } } : model)))
      .catch((error: unknown) => live && setSend((model) => (model ? { ...model, preview: { ...model.preview, problem: t(isApiError(error) && error.kind === 'conflict' ? pdfNeedsKey(error.issues.map(issuePath)) : readProblem(error)) } } : model)))
    return () => {
      live = false
    }
  }, [api, sendParts.language, t])
  // B-W2a-49: Duplicate (band ⋯) and the payment terms library for Terms & delivery (paymentterms.view).
  const duplicate = useDuplicate(api, companyId, (id) => router.push(`${prefix}/sales/quotes/${id}?tab=lines`))
  const termsAllowed = session.permissions.includes('paymentterms.view')
  const [library, setLibrary] = useState<{ items: PaymentTermsRow[] | null; problem: string | null }>({ items: null, problem: null })

  const setValue = useCallback((next: QuoteDetail) => {
    quoteRef.current = next
    setQuote({ status: 'ready', value: next })
  }, [])

  const loadQuote = useCallback(async () => {
    try {
      const next = await getQuote(api, quoteId)
      setValue(next)
      setChanged(null)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setQuote({ status: 'not_found' })
      else if (isApiError(error) && error.kind === 'forbidden') setQuote({ status: 'forbidden' })
      else setQuote({ status: 'error', problem: readProblem(error) })
    }
  }, [api, quoteId, setValue])

  const loadVersions = useCallback(async () => {
    try {
      const answer = await listVersions(api, quoteId)
      setVersions({ items: answer.versions, people: Object.fromEntries(answer.people.map((person) => [person.id, person.name])), problem: null })
    } catch (error) {
      setVersions((current) => ({ ...current, problem: readProblem(error) }))
    }
  }, [api, quoteId])

  const loadApprovals = useCallback(async () => {
    try {
      setApprovals({ items: (await listApprovals(api, 'all', quoteId)).approvals, problem: null })
    } catch (error) {
      setApprovals({ items: null, problem: readProblem(error) })
    }
  }, [api, quoteId])

  const loadAll = useCallback(() => {
    void loadQuote()
    void loadVersions()
    void loadApprovals()
  }, [loadApprovals, loadQuote, loadVersions])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  // The language the draft's PDF is previewed in starts as the quote's own.
  const value = quote.status === 'ready' ? quote.value : null
  // The page reads every price without VAT; `value` keeps the offer as it is stored.
  const read = useMemo(() => (value ? quoteWithoutVat(value) : null), [value])
  const noOrder = useNoOrder(api, quoteId, value?.order?.state === 'WAITS' && session.permissions.includes('orders.manage') ? value.order.reason : null, () => void loadQuote())
  useEffect(() => {
    if (value) setPreviewLanguage(value.current.language === 'en' ? 'en' : 'it')
    // Only when another quote opens (the person's own choice stays while they work on this one).
  }, [value?.id])

  const quoteCompany = value?.companyId ?? null
  useEffect(() => {
    if (tab !== 'terms' || !termsAllowed || !quoteCompany || library.items !== null) return
    listPaymentTerms(api, quoteCompany)
      .then((items) => setLibrary({ items, problem: null }))
      .catch((error: unknown) => setLibrary({ items: [], problem: readProblem(error) }))
  }, [api, tab, termsAllowed, quoteCompany, library.items])

  // The customer (contacts, addresses, tax identity) for Terms & delivery.
  const partyId = value?.partyId ?? null
  const readParty = useCallback(() => {
    if (!partyId) return
    getParty(api, partyId)
      .then((answer) => setParty({ value: answer, problem: null }))
      .catch((error: unknown) => setParty({ value: null, problem: readProblem(error) }))
  }, [api, partyId])
  useEffect(readParty, [readParty])

  // Each style of the lines (and of new blocks), once.
  const styleIds = useMemo(() => [...new Set([...(value?.lines.map((line) => line.styleId) ?? []), ...Object.keys(pending)])], [value?.lines, pending])
  useEffect(() => {
    for (const styleId of styleIds) {
      if (styleId in styles) continue
      setStyles((current) => ({ ...current, [styleId]: current[styleId] ?? null }))
      getStyle(api, styleId)
        .then((style) => setStyles((current) => ({ ...current, [styleId]: style })))
        .catch(() => setStyles((current) => ({ ...current, [styleId]: null })))
    }
  }, [api, styleIds, styles])

  // Approval & sending's PDF (B-TH-257: Documents merged into it): the live preview of a draft, else the version's frozen PDF.
  const sentDocument = versions.items?.find((version) => version.revision === value?.currentRevision)?.document ?? null
  const frozen = !!value && !['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(value.current.status) && sentDocument !== null
  const docKey = value ? `${value.id}:${value.version}:${previewLanguage}:${frozen ? sentDocument?.fileId : 'live'}` : null
  useEffect(() => {
    if (tab !== 'approval' || !value || !docKey) return
    let gone = false
    setDoc((current) => ({ ...current, src: null, problem: null }))
    if (frozen && sentDocument) {
      downloadLink(api, sentDocument.fileId)
        .then(({ download }) => !gone && setDoc({ src: storeUrl(download.url), openHref: null, problem: null, frozen: true }))
        .catch(() => !gone && setDoc({ src: null, openHref: null, problem: 'docs.problem.frozen', frozen: true }))
    } else {
      previewBytes(api, value.id, previewLanguage)
        .then((bytes) => !gone && setDoc({ src: bytes, openHref: previewHref(value.id, previewLanguage), problem: null, frozen: false }))
        .catch((error: unknown) => !gone && setDoc({ src: null, openHref: null, problem: isApiError(error) && error.kind === 'conflict' ? pdfNeedsKey(error.issues.map(issuePath)) : readProblem(error), frozen: false }))
    }
    return () => {
      gone = true
    }
    // The key holds everything the PDF depends on.
  }, [tab, docKey])

  // ---- live ---------------------------------------------------------------------------------------------------------
  // gh-s1-quote (D2): typed terms are unsaved work too (before, a live change or the poll read the quote under them).
  const [termsDirty, setTermsDirty] = useState(false)
  const unsaved = Object.keys(drafts).length > 0 || Object.keys(prices).length > 0 || termsDirty
  useLiveChanges({
    onChange: (change) => {
      if (change.fields.quoteId !== quoteId) return
      if (inFlight.current > 0) return
      if (unsaved) void (change.own || setChanged({ at: new Date().toISOString() }))
      else loadAll()
    },
    onReconnect: () => {
      if (!unsaved && inFlight.current === 0) loadAll()
    },
  })

  // ---- writes ---------------------------------------------------------------------------------------------------------
  /** One write with the quote as it stands now; true when the server took it. */
  const runWrite = useCallback(
    async (write: (current: QuoteDetail) => Promise<QuoteDetail>, done?: QuoteNotice, onAnyway?: (warnings: OverrideWarning[]) => void): Promise<boolean> => {
      const current = quoteRef.current
      if (!current) return false
      inFlight.current++
      setSave({ state: 'saving', at: null })
      try {
        const next = await write(current)
        setValue(next)
        setSave({ state: 'saved', at: new Date().toISOString() })
        if (done) setNotice(done)
        return true
      } catch (error) {
        // owr-s4-ov4b (BLOCKS A20): a stop this person may pass — the caller's "Do it anyway…" asks why.
        const warnings = onAnyway ? overrideWarningsOf(error) : null
        if (warnings) {
          onAnyway!(warnings)
          setSave((state) => ({ state: 'failed', at: state.at }))
          return false
        }
        const problem = writeProblem(error)
        setNotice({ key: problem.key, tone: 'danger' })
        setSave((state) => ({ state: 'failed', at: state.at }))
        if (problem.reload) void loadQuote()
        return false
      } finally {
        inFlight.current--
      }
    },
    [loadQuote, setValue],
  )

  const enqueue = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(work, work)
    queue.current = next.catch(() => undefined)
    return next
  }, [])

  /** A block's typed grid, as line writes, one after the other. */
  const flush = useCallback(
    (styleId: string) =>
      enqueue(async () => {
        const typed = draftsRef.current[styleId]
        const current = quoteRef.current
        if (!typed || !current) return
        const lines = current.lines.filter((line) => line.styleId === styleId)
        const writes = lineWrites(lines, laidOver(gridValueOf(lines), typed))
        let ok = true
        for (const write of writes) {
          const key = `${styleId}:${write.colourwayId}`
          // owr-s4-ov4b (BLOCKS A20): a size or colour the style does not offer yet — "Do it anyway…" fixes the product and writes the line, then
          // the block's other writes go on (flush again).
          const anywayOf = (send: (override: OverrideInput) => Promise<QuoteDetail>) => (warnings: OverrideWarning[]) =>
            setLineAnyway({ warnings, run: async (override) => { if (await runWrite(() => send(override))) { setLineAnyway(null); void flushRef.current(styleId) } } })
          if (write.kind === 'add') {
            const price = pricesRef.current[key]
            const send = (quote: QuoteDetail, override?: OverrideInput) => addLine(api, quote, { styleId, colourwayId: write.colourwayId, sizes: write.sizes, unitPrice: price === undefined ? null : offerPrices(quote).onOrder(price), ...(override ? { override } : {}) }, grains /* F-CP-146 */)
            ok = await runWrite((quote) => send(quote), undefined, anywayOf((override) => send(quoteRef.current!, override)))
            if (ok) setPrices(({ [key]: _gone, ...rest }) => rest)
          } else if (write.kind === 'edit') {
            const send = (quote: QuoteDetail, override?: OverrideInput) => editLine(api, quote, write.lineId, { sizes: write.sizes, ...(override ? { override } : {}) }, grains /* F-CP-146 */)
            ok = await runWrite((quote) => send(quote), undefined, anywayOf((override) => send(quoteRef.current!, override)))
          } else {
            ok = await runWrite((quote) => removeLine(api, quote, write.lineId))
            // The row stays in the block (its colourway is still chosen), now without a line.
            if (ok) setPending((all) => ({ ...all, [styleId]: [...new Set([...(all[styleId] ?? []), write.colourwayId])] }))
          }
          if (!ok) break
        }
        if (ok) {
          const left = cellsLeft(draftsRef.current[styleId], typed)
          const settled = ({ [styleId]: _done, ...rest }: typeof draftsRef.current) => (left ? { ...rest, [styleId]: left } : rest)
          draftsRef.current = settled(draftsRef.current)
          setDrafts(settled)
          // Typed and put back, or a colleague saved the same number: nothing is left to save.
          if (writes.length === 0 && !left) setSave((state) => ({ state: 'saved', at: state.at ?? new Date().toISOString() }))
        }
      }),
    [api, enqueue, runWrite, grains /* F-CP-146 */],
  )

  flushRef.current = flush // owr-s4-ov4b (A20): "Do it anyway…" writes the line, then the block's other writes go on

  const onCells = (styleId: string, next: Record<string, Record<string, number>>, shown: Record<string, Record<string, number>>) => {
    const typed = typedCells(draftsRef.current[styleId], shown, next)
    draftsRef.current = { ...draftsRef.current, [styleId]: typed }
    setDrafts((all) => ({ ...all, [styleId]: typed }))
    setSave((state) => ({ state: 'saving', at: state.at }))
    const timer = timers.current.get(styleId)
    if (timer) clearTimeout(timer)
    timers.current.set(
      styleId,
      setTimeout(() => {
        timers.current.delete(styleId)
        void flush(styleId)
      }, SAVE_DELAY_MS),
    )
  }
  useEffect(() => () => timers.current.forEach((timer) => clearTimeout(timer)), [])

  /** True: saved, or kept for the line that is still to come. */
  const onPrice = async (styleId: string, colourwayId: string, text: string): Promise<boolean> => {
    const parsed = parsePrice(text)
    if (parsed === null) {
      setNotice({ key: 'lines.priceInvalid', tone: 'warning' })
      return false
    }
    const line = quoteRef.current?.lines.find((entry) => entry.styleId === styleId && entry.colourwayId === colourwayId)
    if (!line) {
      setPrices((all) => ({ ...all, [`${styleId}:${colourwayId}`]: parsed }))
      return true
    }
    return enqueue(() => runWrite((quote) => editLine(api, quote, line.id, { unitPrice: offerPrices(quote).onOrder(parsed, line.unitPrice) }, grains /* F-CP-146 */)))
  }

  const onRemoveBlock = (styleId: string) => {
    const lines = quoteRef.current?.lines.filter((line) => line.styleId === styleId) ?? []
    setDrafts(({ [styleId]: _gone, ...rest }) => rest)
    setPending(({ [styleId]: _gone, ...rest }) => rest)
    void enqueue(async () => {
      for (const line of lines) if (!(await runWrite((quote) => removeLine(api, quote, line.id)))) return
      setNotice({ key: 'lines.removed', tone: 'success', params: { count: lines.length } })
    })
  }

  // ---- the style composer ---------------------------------------------------------------------------------------------
  const searchSeq = useRef(0)
  const onComposerQuery = (query: string) => {
    const mine = ++searchSeq.current
    setComposer((current) => ({ ...current, query, results: query.trim() === '' ? current.results : null, problem: null }))
    findStyles(api, query, companyId)
      .then((results) => mine === searchSeq.current && setComposer((current) => ({ ...current, results })))
      .catch((error: unknown) => mine === searchSeq.current && setComposer((current) => ({ ...current, problem: readProblem(error) })))
  }
  const onComposerPick = (styleId: string) => {
    getStyle(api, styleId)
      .then((style) => {
        setStyles((current) => ({ ...current, [style.id]: style }))
        const colours = style.colourways.filter((colourway) => colourway.status === 'ACTIVE').map((colourway) => colourway.id)
        // One colour asks nothing: the product is added, and its sizes wait for the numbers.
        if (colours.length === 1) return addStyle(style, colours)
        setComposer((current) => ({ ...current, chosen: style, picked: colours }))
      })
      .catch((error: unknown) => setComposer((current) => ({ ...current, problem: readProblem(error) })))
  }
  const [justAdded, setJustAdded] = useState<{ readonly styleId: string } | null>(null)
  const addStyle = (style: StyleDetail, picked: readonly string[]) => {
    const existing = new Set(quoteRef.current?.lines.filter((line) => line.styleId === style.id).map((line) => line.colourwayId) ?? [])
    setPending((all) => ({ ...all, [style.id]: [...new Set([...(all[style.id] ?? []), ...picked.filter((id) => !existing.has(id))])] }))
    setComposer(NO_COMPOSER)
    setNotice({ key: 'composer.added', tone: 'info', params: { style: style.name } })
    setJustAdded({ styleId: style.id })
  }
  const onComposerAdd = () => {
    if (composer.chosen) addStyle(composer.chosen, composer.picked)
  }
  // A product that is not there yet: made in the products' own window, for this customer, and then picked as any other.
  const newProduct = useNewProduct({ companyId: value?.companyId ?? companyId, brands: session.permissions.includes('parties.view'), onChanged: () => undefined, onMade: (styleId) => onComposerPick(styleId) })

  // ---- the send dialog (SCR-037) --------------------------------------------------------------------------------------
  const openSend = () => {
    const current = quoteRef.current
    if (!current) return
    const language = current.current.language === 'en' ? 'en' : 'it'
    const label = t('docs.pdfTitle', { number: current.number, revision: current.currentRevision })
    setSend({
      title: t('send.title', { number: current.number, revision: current.currentRevision }),
      documentLabel: label,
      recipient: current.contact ? { name: current.contact.name, email: current.contact.email } : null,
      language,
      how: { kind: 'acceptLink', until: null },
      freezeNote: t('send.freeze', { revision: current.currentRevision, next: current.currentRevision + 1 }),
      recipientCan: [t('send.can.accept'), ...(current.current.depositAmount ? [t('send.can.deposit')] : []), ...(current.current.priceBasis === 'GROSS' ? [t('send.can.consumer')] : [])],
      fields: { cc: '', subject: '', message: '' },
      checks: { status: 'loading' },
      preview: { src: null, openHref: previewHref(current.id, language), problem: null, fileName: `${current.number}-v${current.currentRevision}.pdf` },
      sending: false,
      problem: null,
      result: null,
      canSend: can.send,
    })
    void readSendChecks()
    previewBytes(api, current.id, language)
      .then((bytes) => setSend((model) => (model ? { ...model, preview: { ...model.preview, src: bytes } } : model)))
      .catch((error: unknown) => setSend((model) => (model ? { ...model, preview: { ...model.preview, problem: t(isApiError(error) && error.kind === 'conflict' ? pdfNeedsKey(error.issues.map(issuePath)) : readProblem(error)) } } : model)))
  }
  // An address or an e-mail the customer does not have yet is added over the quote, and what waited for it is read again; a window that was
  // open to send stays as it was typed.
  const mayWriteParty = session.permissions.includes('parties.manage')
  const missing = useMissingData({
    api,
    quote: value,
    onPlace: (patch) => enqueue(() => runWrite((current) => updateQuote(api, current, patch), { key: 'terms.saved', tone: 'success' })) as Promise<boolean>,
    onCustomer: readParty,
    onPlaced: () => {
      void loadQuote()
      if (sendOpen.current) reopenSend()
    },
    onProblem: () => setNotice({ key: 'missing.failed', tone: 'danger' }),
  })
  const waysOn = (): SendWays => {
    const draft = can.manage && value?.current.status === 'DRAFT' && mayWriteParty
    return {
      add: (at) => (draft && nothingToChoose(at, party.value) ? () => missing.open(at) : null),
      companyHref: value && session.permissions.includes('companies.view') ? `${prefix}/admin/companies/${encodeURIComponent(value.companyId)}?tab=legal` : null,
      customerHref: value && session.permissions.includes('parties.view') ? `${prefix}/sales/customers/${encodeURIComponent(value.partyId)}?tab=terms` : null,
    }
  }
  const readSendChecks = async () => {
    const current = quoteRef.current
    if (!current) return
    setSend((model) => (model ? { ...model, checks: { status: 'loading' } } : model))
    try {
      const check = await sendCheck(api, current.id)
      // B-W2b-368 (XF1:04): an MTM_* check names its unit's rider profile (the units read only when such a check is there).
      const units = check.checks.some((item) => isMtmCode(item.code)) ? await quoteUnits(api, current.id).catch(() => null) : null
      setSend((model) =>
        model
          ? {
              ...model,
              recipient: check.recipient ? { name: check.recipient.name, email: check.recipient.email } : null,
              language: check.language,
              how: { kind: 'acceptLink', until: check.linkExpiresAt },
              noMail: !check.mailReady, // gh-s1-mail-links (glitch hunt T1): said before the button
              fields: { ...model.fields, subject: model.fields.subject || check.subject || '', message: model.fields.message },
              checks: { status: 'ready', items: sendItems(check, t, tabHref, { units, t: fixT, prefix, mayOpen: session.permissions.includes(MTM_PERMISSIONS.view) }, grains /* F-CP-146 */, waysOn()) },
            }
          : model,
      )
    } catch (error) {
      setSend((model) => (model ? { ...model, checks: { status: 'error', problem: t(readProblem(error)) } } : model))
    }
  }
  // Their contact sees no prices: another person is one press, saved on the quote, and the window reads itself again (what was typed stays).
  const noPrices = useNoPrices(send ? value?.partyId : null, value?.companyId)
  const seesNone = noPricesFor(noPrices, { contactId: value?.contactId, emails: send?.fields.cc.split(/[;,\s]+/) })
  const mayRename = can.manage && value?.current.status === 'DRAFT'
  const sendOpen = useRef(false)
  sendOpen.current = send !== null
  const theirAnswer = useTheirAnswer(
    api,
    useCallback(() => quoteRef.current, []),
    (next, answer) => {
      setValue(next)
      setNotice(answer === 'DECLINED' ? { key: 'notice.theirNo', tone: 'success' } : next.order?.state === 'MADE' && next.order.number ? { key: 'notice.theirYes', tone: 'success', params: { number: next.order.number } } : { key: 'notice.theirYesWaits', tone: 'success' })
      void loadApprovals()
      void loadVersions()
    },
  )
  const reopenSend = () => {
    const typed = send?.fields
    openSend()
    if (typed) setSend((model) => (model ? { ...model, fields: typed } : model))
  }
  const sendTo = (contactId: string) => {
    void (enqueue(() => runWrite((current) => updateQuote(api, current, { contactId }), { key: 'terms.saved', tone: 'success' })) as Promise<boolean>).then((saved) => {
      if (saved) reopenSend()
    })
  }
  // B-TH-257 (O-SAL-QUO-REC.band-F03): the accepted quote's order, made now from its accepted version (orders.manage). owr-s2-ov3
  // (BLOCKS A16, A17): refused only by stops this person may pass (on hold, a PO number to follow) — "Do it anyway…" asks why, then the
  // order is asked again with the reason; a hard stop stays the notice.
  const makeOrder = (override?: OverrideInput | null, theirNumber: string | null = null) => {
    const current = quoteRef.current
    if (!current || busy || current.order?.state !== 'WAITS') return
    setBusy(true)
    setNotice(null)
    makeOrderFromQuote(api, current.current.id, theirNumber, override ?? undefined)
      .then((answer) => {
        setMakeAnyway(null)
        setNotice({ key: 'notice.orderMade', tone: 'success', params: { number: answer.order.number } })
      })
      .catch((error: unknown) => {
        const warnings = override || theirNumber ? null : overrideWarningsOf(error)
        setMakeAnyway(warnings)
        if (!warnings) setNotice({ key: writeProblem(error).key, tone: 'danger' })
      })
      .finally(() => {
        setBusy(false)
        void loadQuote()
      })
  }
  const doSend = (override?: OverrideInput) => {
    const current = quoteRef.current
    const model = send
    if (!current || !model) return
    setSend({ ...model, sending: true, problem: null })
    inFlight.current++
    // B-TH-202: with the person's recorded "Send outside this customer" tick, when the send asked for it.
    sendQuote(api, current, { cc: parseCc(model.fields.cc).valid, subject: model.fields.subject, message: model.fields.message, sendOutside: model.outside?.checked === true, ...(override ? { override } : {}) })
      .then((answer) => {
        setSendAnyway(null)
        setValue(answer.quote)
        setSend((state) => (state ? { ...state, sending: false, result: { delivery: answer.delivery, to: answer.sent.to, at: answer.sent.sentAt, linkUntil: answer.sent.link.expiresAt, linkOnce: answer.linkOnce?.url ?? null /* gh-s1-mail-links */ } } : state))
        void loadVersions()
      })
      .catch((error: unknown) => {
        // owr-s4-ov4a (BLOCKS A21, A41): only stops this person passes — "Do it anyway…" asks why, then the send goes again.
        const warnings = override ? null : overrideWarningsOf(error)
        setSendAnyway(warnings)
        if (warnings) {
          setSend((state) => (state ? { ...state, sending: false, problem: null } : state))
          return
        }
        // B-TH-202 (the brand wall): an address of another customer — the dialog asks "Send outside this customer".
        const outside = outsideRefusalOf(error)
        if (outside && !outside.hidden) {
          setSend((state) => (state ? { ...state, sending: false, problem: null, outside: { lines: outside.lines, checked: false } } : state))
          return
        }
        const problem = writeProblem(error)
        setSend((state) => (state ? { ...state, sending: false, problem: t(problem.key === 'problem.write.state' ? 'send.refused' : problem.key) } : state))
        if (problem.reload) {
          void loadQuote()
          void readSendChecks()
        }
      })
      .finally(() => {
        inFlight.current--
      })
  }

  // ---- dialogs ----------------------------------------------------------------------------------------------------------
  const decide = async (work: () => Promise<boolean>): Promise<boolean> => {
    setBusy(true)
    try {
      const done = await work()
      if (done) {
        void loadApprovals()
        void loadVersions()
      }
      return done
    } finally {
      setBusy(false)
    }
  }

  // B-W2b-316: the W2b parts' container (its own reads and writes; the quote it answers comes back through setValue).
  const depth = useQuoteDepth({ api, quote: read, prefix, tab, me: session.user.id, permissions: session.permissions, grains, can, styles, versions, today: companyToday(), onQuote: setValue, onVersions: () => void loadVersions(), contacts: party.value?.contacts ?? null })
  // B-W2b-343: the price parts' container (its own reads and writes; the quote it answers comes back through setValue).
  const priceDepth = usePriceDepth({ api, quote: read, tab, grains, can, onQuote: setValue })

  const model: QuoteRecordViewModel = {
    prefix,
    me: session.user.id,
    tab,
    grains,
    can,
    quote: read ? { status: 'ready', value: read } : quote,
    styles,
    drafts,
    pendingColourways: pending,
    prices,
    save,
    composer,
    justAdded,
    versions,
    approvals,
    party,
    previewLanguage,
    document: doc,
    send,
    dialog,
    costOpen,
    busy,
    notice,
    changed,
    today: companyToday(),
    // ---- B-TH-257
    personId: session.user.id,
    readsRequests: session.permissions.includes('sales.inquiries.view'),
    orders: { view: session.permissions.includes('orders.view'), make: session.permissions.includes('orders.manage') },
    noOrder,
    library: { ...library, allowed: termsAllowed },
    duplicate: duplicate.model,
  }

  return (
    <QuoteRecordView
      model={model}
      depth={{ ...depth, ...priceDepth }}
      mailState={value ? <PaperMailState record={{ type: 'Quote', id: value.id }} /> : null}
      alone={value?.approval.alone ? <Alone says={value.approval.alone} companyId={value.companyId} onSwitched={() => void loadQuote()} /> : null}
      proofs={value ? <QuoteProofs api={api} quoteId={value.id} /> : null}
      // B-TH-257: the docked thread (Head with Activity's doors, files line, Files view, feed, box) of THIS quote and its customer only.
      // owr-s2-25 (the Owner 2026-11-30; research A6): no print address, no print form — the thread's "Print or save as PDF" goes everywhere.
      thread={
        value ? (
          <OfficeRecordThread
            docked
            record={{ type: 'Quote', id: value.id, companyId: value.companyId, siteId: null }}
            title={`${value.number} · ${value.party.legalName}`}
            recordLabel={value.number}
            party={{ id: value.partyId, name: value.party.legalName }}
            partyRole="customer"
          />
        ) : null
      }
      // B-TH-280: the quote's custom fields at the end of its first tab (Lines), as the old panels drew them above theirs.
      fields={value && tab === 'lines' ? <RecordCustomFields record={{ type: 'Quote', id: value.id }} title={value.number} /> : null}
      actions={{
        onRetry: loadAll,
        onReload: loadAll,
        onCells,
        onPrice,
        onRemoveBlock,
        onAddColourway: (styleId, colourwayId) => setPending((all) => ({ ...all, [styleId]: [...new Set([...(all[styleId] ?? []), colourwayId])] })),
        onRetrySave: () => {
          for (const styleId of Object.keys(draftsRef.current)) void flush(styleId)
        },
        onComposerQuery,
        onComposerPick,
        ...(can.products ? { onNewProduct: (name: string) => newProduct.open({ name, customer: value ? { id: value.partyId, name: value.party.legalName } : null }) } : {}),
        onComposerToggle: (colourwayId) => setComposer((current) => ({ ...current, picked: current.picked.includes(colourwayId) ? current.picked.filter((id) => id !== colourwayId) : [...current.picked, colourwayId] })),
        onComposerAdd,
        onComposerClear: () => setComposer((current) => ({ ...current, chosen: null, picked: [] })),
        onTermsSave: (patch) => enqueue(() => runWrite((current) => updateQuote(api, current, patch), { key: 'terms.saved', tone: 'success' })) as Promise<boolean>,
        ...(mayWriteParty ? { onMissing: missing.open } : {}),
        onTermsDirty: setTermsDirty, // gh-s1-quote (D2): stable (a state setter)
        onDialog: setDialog,
        onCostWindow: (open) => {
          if (open) setDialog(null)
          setCostOpen(open)
        },
        onCosts: (costs) =>
          enqueue(() =>
            runWrite(
              async (current) => {
                let next = current
                for (const { styleId, unitCost } of costs) {
                  next = await setCost(api, next, styleId, unitCost)
                  setValue(next) // each stands by itself: the next one, or another try, goes on from it
                }
                return next
              },
              { key: 'cost.done', tone: 'success' },
            ),
          ) as Promise<boolean>,
        // F-CQ-204: the quote's own acts (record/acts.ts QUOTE_ACTS) — the same as a list's row opens.
        onAsk: (note) => decide(() => runWrite((current) => QUOTE_ACTS.ask.run(api, current, note), QUOTE_ACTS.ask.done({ currentRevision: quoteRef.current?.currentRevision ?? 0 }))),
        onWithdraw: (reason) => decide(() => runWrite((current) => QUOTE_ACTS.withdraw.run(api, current, reason), QUOTE_ACTS.withdraw.done({ currentRevision: quoteRef.current?.currentRevision ?? 0 }))),
        onApprove: (note) => decide(() => runWrite((current) => QUOTE_ACTS.approve.run(api, current, note), QUOTE_ACTS.approve.done({ currentRevision: quoteRef.current?.currentRevision ?? 0 }))),
        onReject: (reason) => decide(() => runWrite((current) => QUOTE_ACTS.reject.run(api, current, reason), QUOTE_ACTS.reject.done({ currentRevision: quoteRef.current?.currentRevision ?? 0 }))),
        onCancelQuote: (reason) => decide(() => runWrite((current) => QUOTE_ACTS.cancel.run(api, current, reason), QUOTE_ACTS.cancel.done({ currentRevision: quoteRef.current?.currentRevision ?? 0 }))),
        onRevise: (changeNote) => decide(() => runWrite((current) => QUOTE_ACTS.revise.run(api, current, changeNote), QUOTE_ACTS.revise.done({ currentRevision: quoteRef.current?.currentRevision ?? 0 }))),
        onNewLink: () => decide(() => runWrite((current) => QUOTE_ACTS.newLink.run(api, current, '', setNotice), QUOTE_ACTS.newLink.done({ currentRevision: quoteRef.current?.currentRevision ?? 0 }))),
        onOpenSend: openSend,
        onTheirAnswer: theirAnswer.open,
        onPreviewLanguage: setPreviewLanguage,
        onDownload: (fileId) => {
          downloadLink(api, fileId)
            .then(({ download }) => {
              const anchor = document.createElement('a')
              anchor.href = storeUrl(download.url)
              anchor.rel = 'noopener'
              document.body.appendChild(anchor)
              anchor.click()
              anchor.remove()
            })
            .catch((error: unknown) => setNotice({ key: readProblem(error), tone: 'danger' }))
        },
        onDismissNotice: () => setNotice(null),
        // B-TH-257 (O-SAL-QUO-REC.band-F03): the accepted quote's order, made now from its accepted version (orders.manage).
        onMakeOrder: () => makeOrder(),
        ...duplicate.actions,
        onDuplicateStart: () => {
          const current = quoteRef.current
          if (!current) return
          duplicate.open({
            id: current.id,
            number: current.number,
            partyId: current.partyId,
            partyName: current.party.legalName,
            revision: current.currentRevision,
            versions: (versions.items ?? []).map((version) => ({ id: version.id, revision: version.revision, status: version.status })).sort((a, b) => b.revision - a.revision),
          })
        },
        onUseListPrice: (lineId) => {
          const line = quoteRef.current?.lines.find((entry) => entry.id === lineId)
          if (!line?.listUnitPrice) return
          void enqueue(() => runWrite((quote) => editLine(api, quote, line.id, { unitPrice: line.listUnitPrice ?? null }, grains /* F-CP-146 */), { key: 'lines.backToList', tone: 'success', params: { colour: line.colourway.code } }))
        },
      }}
      sendParts={seesNone && noPrices ? { ...sendParts.parts, who: <NoPricesStop person={seesNone} noPrices={noPrices} others={seesNone.contactId === value?.contactId && mayRename && party.value ? readersOf(party.value.contacts, noPrices) : undefined} onPick={sendTo} />, held: t('check.READS_NO_PRICES') } : sendParts.parts}
      sendActions={{
        // B-TH-202: a changed copy line asks the recipient rule again (the refusal named the old addresses).
        onField: (field, text) => setSend((current) => (current ? { ...current, fields: { ...current.fields, [field]: text }, ...(field === 'cc' ? { outside: null } : {}) } : current)),
        onSendOutside: (checked) => setSend((current) => (current?.outside ? { ...current, outside: { ...current.outside, checked } } : current)),
        onSend: () => doSend(),
        onClose: () => {
          setSendAnyway(null)
          setSend(null)
        },
        onRetryChecks: () => void readSendChecks(),
        onNewLink: () => {
          setSend(null)
          setDialog('newLink')
        },
      }}
      anyway={
        <>
          {noOrder.window}
          {theirAnswer.window}
          {newProduct.window}
          {missing.window}
          <DoItAnywayWindow open={sendAnyway !== null} onClose={() => setSendAnyway(null)} warnings={sendAnyway ?? []} act={{ words: t('send.anyway'), run: (override) => doSend(override), busy: send?.sending === true }} />
          <DoItAnywayWindow open={lineAnyway !== null} onClose={() => setLineAnyway(null)} warnings={lineAnyway?.warnings ?? []} act={{ words: t('lines.anyway'), run: (override) => void lineAnyway?.run(override) }} />
          <DoItAnywayWindow open={makeAnyway !== null} onClose={() => setMakeAnyway(null)} warnings={makeAnyway ?? []} act={{ words: t('record.makeOrder'), run: (override) => makeOrder(override), busy }} instead={{ code: 'PO_NUMBER_REQUIRED', label: t('record.theirNumber'), max: 100, run: (number, override) => makeOrder(override, number) }} />
        </>
      }
    />
  )
}
