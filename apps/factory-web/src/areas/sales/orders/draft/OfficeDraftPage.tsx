'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { SaveStatusState } from '@nexus/ui/components/SaveStatus/index'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useLiveBus } from '../../../../shell/live/use-live'
import { WithMessages } from '../../../../record-panels/i18n'
import { useT } from '../../../../lib/i18n/provider'
import { COMPOSE_NS } from '../../../../lib/request-compose/model'
import { emptiedAgain, filledFrom } from '../../../../lib/record-thread/brought-mail/model'
import { isDesigner } from '../../../../lib/session/designer'
import { useBroughtMail } from '../../../_shared/record-thread/use-brought-mail'
import { sendDraftFiles } from '../../../../lib/order-draft/send-files'
import { StoreError } from '../../../../record-panels/store'
import { TYPING_PAUSE_MS, changedByOf, choicesTyped, customLinesOf, draftFilesOf, draftMailName, draftTitleOf, filesClosedWords, headerChanges, headerDirty, headerDraftOf, headerOnDraft, headerProblem, HEADER_FIELDS, filesAddHeld, officeLineWarningsOf, optionHeld, personBody, personChanges, personDraftOf, personProblems, productRowsOf, sizesBody, shipToOptions, todayIn, uploadsOpenOf, type HeaderDraft, type HeaderField, type PersonDraft, saysNothing, NOTE_MAX, SUBJECT_MAX } from '../../../../lib/order-draft/model'
import type { CustomLineFields, DraftChoice, DraftFile, DraftFilePart, DraftRecord, RowVerdict, SavedBy } from '../../../../lib/order-draft/schema'
import type { ModelStyle } from '../../../../lib/order-lines/model'
import type { SaveFactoryPrice, SaveGridRows } from '../../../../lib/lines-grid/draft/model'
import { NotSavedWindow } from '../../../../lib/lines-grid/draft/NotSavedWindow'
import { orderLogPath, orderLogReader } from '../../../../lib/change-log/api'
import { useDraftFiles } from '../../../../lib/lines-grid/draft/use-draft-files'
import { useLeaveLines, useSettledLines } from '../../../../lib/lines-grid/draft/use-settled-lines'
import { DRAFT_NS, DraftDoorProvider, useDraftWords } from '../../../../lib/order-draft/words'
import type { UploadRow } from '../../../../lib/order-draft/view/files'
import { attach } from '../../../../lib/order-draft/view/OrderTop'
import { piecesOpenOf, type PiecesMode } from '../../../../lib/order-draft/view/RowWindows'
import { CUSTOM_LINE_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { CODE_TRIES, codeFromName, codeTry } from '@nexus/factory-domain/product/styles/code'
import { STYLE_CODE } from '@nexus/factory-domain/product/styles/rules'
import { findCustomerStyles, listRequestCustomers, readStyle, listScales, type ScaleOption } from '../../inquiries/api'
import { mapStylesOf } from '../../inquiries/catalogue-model'
import type { StyleDraftDraft } from '../../inquiries/model'
import { DRAFT_AGAIN_TERM, DRAFT_FROM_TERM } from '../../inquiries/model' // owr-s2-ov1c (BLOCKS A3): Make order's landing
import { listCustomerDrafts, type DraftRow } from '../../customers/record/drafts/api'
import { officeDraftHref } from '../../customers/record/drafts/model'
import { useNewCustomer } from '../../customers/new-brand/use-new-customer'
import { NEW_NS } from '../../../products/styles/new/model'
import { useNewProduct } from '../../../products/styles/new/use-new-product'
import { confirmDraft, createOfficeDraft, makeDraftStyle, officeDraftPort, readOfficeRequest, requestPreviewsRoute, restrictRequest, type ConfirmAnswer, type OfficeRead } from './api'
import { useConfirmUndo } from './use-confirm-undo'
import { RefusedBack } from './RefusedBack'
import { PagePerOrder } from './PagePerOrder'
import { useRefuseOrder } from './RefuseOrder'
import { refuseCatalogueOrder } from '../../inquiries/api'
import { answeredOf } from '../../inquiries/catalogue-model'
import { useConfirmOrder } from './use-confirm-order' // owb-of5 step 4: the ONE Confirm window's state and send (the promised day)
import { BEFORE_CONFIRM_TABS, OfficeDraftView } from './view/OfficeDraftView'
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { officeFileRoutes } from '../../../_shared/record-thread/file-acts-api'
// ---- owb-of5 step 1 (L3: Draft and Sent keep this page; of5 puts the order band on it): the band's read (owb-of1 Shape) and the picture's ports
import { giveToCustomersDesigner, readRequestBand, type RequestBand } from '../record/band/api'
import { orderPicturePath, orderPictureSaver, pictureReader } from '../../../../lib/record-picture/api'
import { pictureKindOf, type PictureChoice } from '../../../../lib/record-picture/order-picture'
import { draftPictureUpload } from '../../../../lib/record-picture/upload-ports' // owr-s2-13 (step 3)
import { draftLoadOf } from '../record/with-sales' // owr-s2-4 step 5 (O16) · owr-s2-36 step 1 (S2-18): the page read decides
import { requestHeadOf, requestTitleOf } from './request-title' // owr-s2-42 item 3: the chat's title = the band's (ONE rule)
import { FirstPriceWindow } from '../../pricelists/first/FirstPriceWindow'
import { typesPrices } from '../../pricelists/first/model'
import { saidMissing } from './missing'
import { useFlowWords } from '../record/flow-words' // owr-s2-42 item 3: "New order", "Draft order" (the band's words)
import { abilitiesOf, recordTabs, type RecordTab } from '../model' // owr-s2-4 (C-O7)
import { useSetPrice } from '../price/use-set-price'
import { BeforeWorkCard } from '../before-work/BeforeWorkCard'
import { requestPiecesOf } from '../before-work/pieces'
import { officeWaitDoorsOf, useOrderPage, withPageFacts } from '../record/page/use-order-page' // N14, N15, N32 (owner round 2026-12-17, Session 3)
import { pictureSetSeen } from '../../../../lib/record-picture/changed' // N9
import { ADD_TERM, draftAddDoorOf, withoutAddTerm } from '../../../../lib/order-draft/add-door' // owr-s2-fl1 row 1: S4's add=1 door
import { recordSchema } from '../../../../lib/order-draft/schema' // owr-s2-fl2 row 9: the columns' answer is the request's record
import { ownColumnsPort } from '../../../../lib/order-lines/api' // owr-s2-fl2 row 9: "Add a column…"
import { OwnColumnsWindow } from '../../../../lib/order-lines/own-columns/OwnColumnsWindow'
import type { OwnColumn } from '../../../../lib/order-lines/schema'
// ---- end owb-of5
import { backToAgreed, setOurPrice } from '../../../finance/prices-by-customer/api'
import { useRequestDesign } from './use-request-design' // owr-s1-r5-3: the design of a Draft / Sent order (state, send, Decide for <customer>…)
import { isThrownAway } from './thrown-away'
import { CustomerOverrideProvider } from '../../../_shared/customer-override/CustomerOverride' // owr-s1-r5-3: the confirmed order's ONE part
import { DesignLook } from '../../../_shared/design-look/DesignLook' // one way for a design to the customer: the look, then the send
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow' // owr-s1-r5-3: a design already waits (REPLACES_WAITING)

/**
 * `/w/<co>/sales/orders/new` (no `?party=`) — the office's door to the ONE draft order (THE SIMPLE ORDER START, od-w2.1; R1–R3): the
 * start (the customer picked above the mail, nothing else required; the first input makes the draft for THAT customer) and the draft
 * `?draft=<id>`: the same shared page the portal draws, in the office's record frame with the draft's office thread (office notes
 * allowed), its host cards in ONE row under Still open — Confirm order (+ the Confirm window: what the rows left open), Design work
 * (Make style draft) and Price (the price grain only). Every write is the SAME draft command the portal calls, on the office's routes,
 * at the draft's version; the customer's live portal page hears it. `orders.manage` writes; `orders.view` reads (read only, said).
 */
export function OfficeDraftPage() {
  return (
    <WithMessages namespaces={[DRAFT_NS, 'ds-words', 'lists', 'records', 'orders' /* od-fx8 W-02: the band's ‹ Orders, New order */, 'sales-inquiries', COMPOSE_NS, 'products', NEW_NS]}>
      {/* The office's whole word set (its voice) for the container's own words too. */}
      <DraftDoorProvider door="office">
        <OrderPages />
      </DraftDoorProvider>
    </WithMessages>
  )
}

/** One address for every draft and sent order; a page of its own for each of them. */
function OrderPages() {
  const id = useSearchParams()?.get('draft') ?? null
  return <PagePerOrder id={id}>{(made) => <OfficeDraftContainer onMade={made} />}</PagePerOrder>
}

type Load = 'loading' | 'error' | 'missing' | 'withSales' /* owr-s2-4 step 5 (O16) */ | 'ready'
interface PiecesState {
  rowId: string
  mode: PiecesMode
  total: string
  cells: Record<string, number>
  typed?: boolean
  busy: boolean
  failed: string | null
}
interface OptionsState {
  rowId: string
  topic: string
  typed: string
  busy: boolean
  failed: string | null
}
interface PersonState {
  lineId: string
  personId: string | null
  draft: PersonDraft
  typed?: boolean
  showProblems: boolean
  busy: boolean
  failed: string | null
}
export type { ConfirmState } from './use-confirm-order' // owb-of5 step 4: the window's state lives with its hook now
interface StyleState {
  draft: StyleDraftDraft
  scales: { status: 'loading' } | { status: 'ready'; value: readonly ScaleOption[] } | { status: 'error'; problem: string }
  busy: boolean
  failed: string | null
}

/** A style of the customer's catalogue as this page's lists read it (Session 2 PR 2: + its kind, sizes, colours and picture). */
type OfficeStyle = ModelStyle & { readonly status: string; readonly brand: { readonly id: string } | null }

/** What ends the wait of a sent order, or begins it again. */
const DECISIONS: ReadonlySet<string> = new Set(['accepted', 'refused', 'open_again', 'withdrawn', 'taken_back'].map((what) => `portal_order_request.${what}`))

const kindOf = (error: unknown): string | null => (isApiError(error) ? error.kind : null)

function OfficeDraftContainer({ onMade }: { /** The start page made its order: this page goes on with it. */ readonly onMade: (id: string) => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const search = useSearchParams()
  const words = useDraftWords()
  const { t, locale } = words
  const tc = useT(COMPOSE_NS)
  const ti = useT('sales-inquiries') // owr-s2-ov1c: the request's words (the page loads that namespace)
  const port = useMemo(() => officeDraftPort(api), [api])
  const prefix = companyPrefix(session.company?.code ?? '')
  const companyId = session.company?.id ?? null
  const may = (permission: string) => session.permissions.includes(permission)
  const manages = may('orders.manage')
  const draftId = search?.get('draft') ?? null
  const today = useMemo(() => todayIn(), [])

  // ── state ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const [partyId, setPartyId] = useState<string | null>(null)
  const [customers, setCustomers] = useState<{ state: 'loading' | 'error' | 'ready'; rows: { id: string; label: string }[] }>({ state: 'loading', rows: [] })
  const [drafts, setDrafts] = useState<{ state: 'off' | 'loading' | 'error' | 'ready'; rows: DraftRow[] }>({ state: 'off', rows: [] })
  const [load, setLoad] = useState<Load>(draftId ? 'loading' : 'ready')
  const [record, setRecord] = useState<DraftRecord | null>(null)
  const [office, setOffice] = useState<OfficeRead | null>(null)
  const [header, setHeader] = useState<HeaderDraft>(headerDraftOf(null))
  const [headerErrors, setHeaderErrors] = useState<Partial<Record<HeaderField, string>>>({})
  const [save, setSave] = useState<SaveStatusState>({ kind: 'idle' })
  const [problem, setProblem] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [staleBy, setStaleBy] = useState<SavedBy | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [styles, setStyles] = useState<OfficeStyle[] | null>(null)
  const [piecesWin, setPiecesWin] = useState<PiecesState | null>(null)
  const [optionsWin, setOptionsWin] = useState<OptionsState | null>(null)
  const [person, setPerson] = useState<PersonState | null>(null)
  const [styleWin, setStyleWin] = useState<StyleState | null>(null)
  // The message and the attachments stand on the lines at the start, on the draft this visit made, and on a draft without a message yet; a
  // message that was there when the draft was opened is the customer's own: it reads on Overview, its files on Files (design 2).
  const [letter, setLetter] = useState(true)
  const [done, setDone] = useState<ConfirmAnswer['made'] | null>(null)
  const [band, setBand] = useState<RequestBand | null>(null) // owb-of5: the band of a Draft or Sent order (null: not read, or before of1)

  /** The person is still on this page: an answer that comes later takes nobody away from another one. */
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  const recordRef = useRef<DraftRecord | null>(null)
  recordRef.current = record
  const headerRef = useRef(header)
  headerRef.current = header
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => (typingTimer.current ? clearTimeout(typingTimer.current) : undefined), [])
  const keys = useRef<Map<string, string>>(new Map())
  const keyFor = (name: string, body: unknown) => {
    const text = `${name}:${JSON.stringify(body)}`
    let key = keys.current.get(text)
    if (!key) {
      key = newIdempotencyKey()
      keys.current.set(text, key)
    }
    return key
  }
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const enqueue = <T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(work, work)
    queue.current = next.catch(() => undefined)
    return next
  }
  /** Why nothing can be written now (words): a role that reads orders only. */
  const held = manages ? null : t('save.readonly')
  /** A refusal in words: the API's own sentence where it gives one, else the part's. */
  const refusalWords = (error: unknown): string => (isApiError(error) && error.message ? error.message : t('refusal.other'))

  const apply = useCallback((next: DraftRecord) => {
    recordRef.current = next
    setRecord(next)
    setStale(false)
    setProblem(null)
  }, [])
  const startFrom = useCallback((next: DraftRecord) => {
    setHeader(headerDraftOf(next.request))
    headerRef.current = headerDraftOf(next.request)
    setHeaderErrors({})
    setStale(false)
    setStaleBy(null)
    setUploads([])
  }, [])
  const refused = useCallback(
    (error: unknown) => {
      setProblem(refusalWords(error))
      if (kindOf(error) !== 'conflict') return
      setStale(true)
      const id = recordRef.current?.request.id
      if (id)
        port
          .read(id)
          .then((next) => setStaleBy(changedByOf(next.request)))
          .catch(() => undefined)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [port],
  )

  // ── reads ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** The newest read wins: the answer to an older one, late on a slow line, never puts back what an act just changed. */
  const officeReads = useRef(0)
  /** Moves with each read: a price, or who has the design, is no new version of the order, and "Before the work starts" reads itself again with this. */
  const [officeRead, setOfficeRead] = useState(0)
  const readOffice = useCallback((id: string) => {
    const mine = ++officeReads.current
    setOfficeRead(mine)
    const newest = () => mine === officeReads.current
    // owb-of5: the band's own read beside the office read (its number, subject, picture, life, open details, what this reader may do).
    readRequestBand(api, id)
      .then((read) => void (newest() && setBand(read)))
      .catch(() => void (newest() && setBand(null)))
    readOfficeRequest(api, id)
      .then((read) => {
        if (!newest()) return
        setOffice(read)
        setPartyId(read.request.party.id)
      })
      .catch(() => void (newest() && setOffice(null)))
  }, [api])
  const read = useCallback(async () => {
    if (!draftId) return
    try {
      const next = await port.read(draftId)
      apply(next)
      startFrom(next)
      setLetter(!next.request.note?.trim())
      setLoad('ready')
      readOffice(draftId)
    } catch (error) {
      // owr-s2-36 step 1 (S2-18): a 404 asks the page read (the band, assertSeesPage) — a designer not on it reads "with sales".
      setLoad(await draftLoadOf(error, () => readRequestBand(api, draftId)))
    }
  }, [api, port, draftId, apply, startFrom, readOffice])
  useEffect(() => {
    if (!draftId) return
    if (recordRef.current?.request.id === draftId) {
      setLoad('ready')
      return
    }
    setLoad('loading')
    void read()
  }, [draftId, read])
  // A customer who is not in the list is made here, and the order goes on with them.
  const newcomer = useNewCustomer(companyId, {
    made: (customer) => {
      setCustomers((now) => ({ ...now, rows: [...now.rows.filter((row) => row.id !== customer.id), { id: customer.id, label: customer.name }] }))
      setPartyId(customer.id)
      setStyles(null)
    },
    takenBack: (id) => {
      setCustomers((now) => ({ ...now, rows: now.rows.filter((row) => row.id !== id) }))
      setPartyId((now) => (now === id ? null : now))
    },
  })
  // The start: the company's customers (as New request picks them).
  useEffect(() => {
    // od-fx8 W-08: a reader (no orders.manage) starts no draft: no customer is read (its start says so in words).
    if (draftId || !companyId || !manages) return
    listRequestCustomers(api, companyId)
      .then((answer) => setCustomers({ state: 'ready', rows: answer.customers.map((row) => ({ id: row.id, label: `${row.code} · ${row.tradeName ?? row.legalName}` })) }))
      .catch(() => setCustomers({ state: 'error', rows: [] }))
  }, [api, companyId, draftId, manages])
  // The picked customer's drafts to continue, and its catalogue for the Product cell (its own label's styles and the open ones).
  // owr-s2-f2b (the lead's fold 2026-12-03): a style with the customer's brand is "Your designs", one without is "The factory's range"
  // owr-s2-addline: + its status and brand (the Add a line window offers ACTIVE styles only, P oplus.js:44)
  const readCustomerStyles = useCallback(
    async (): Promise<OfficeStyle[]> => mapStylesOf(await findCustomerStyles(api, partyId!), partyId!).map((style) => ({ id: style.id, code: style.code, name: style.name, ownLabel: !!style.brand, status: style.status, brand: style.brand ?? null, sizes: style.sizes, productType: style.productType ?? null, kindName: style.typeName ?? null, picture: style.thumbnail ? `/api/product/pictures/${encodeURIComponent(style.thumbnail.fileId)}` : null })),
    [api, partyId],
  )
  useEffect(() => {
    if (!partyId) return
    if (!draftId) {
      setDrafts({ state: 'loading', rows: [] })
      listCustomerDrafts(api, partyId)
        .then((rows) => setDrafts({ state: 'ready', rows }))
        .catch(() => setDrafts({ state: 'error', rows: [] }))
    }
    readCustomerStyles() // Session 2 PR 2: this customer's and everybody's, all of them, from the server
      .then(setStyles)
      .catch(() => setStyles([]))
  }, [api, partyId, draftId, readCustomerStyles])

  // Session 2 PR 2: the colours of a product a line names (the Colour cell's list) — read once per product, as it is used.
  const colourKey = styles ? [...new Set((record?.request.customLines ?? []).flatMap((line) => (line.style ? [line.style.id] : [])))].filter((id) => styles.some((style) => style.id === id && !style.colours)).join(',') : ''
  const readColours = useCallback(
    async (styleId: string, signal?: AbortSignal) => {
      const style = await readStyle(api, styleId, signal, partyId) // the brand wall: no colour made for another customer, picked or pasted
      const colours = style.colourways.filter((colour) => colour.status !== 'ARCHIVED').map((colour) => ({ id: colour.id, name: colour.name }))
      setStyles((now) => now?.map((entry) => (entry.id === styleId ? { ...entry, colours } : entry)) ?? now)
      return colours
    },
    [api, partyId],
  )
  useEffect(() => {
    if (!colourKey) return
    const control = new AbortController()
    for (const id of colourKey.split(',')) readColours(id, control.signal).catch(() => undefined) // the colour may still be typed in words
    return () => control.abort()
  }, [readColours, colourKey])

  // Session 2 PR 2 (the lead's points 1 and 2): Confirm and leaving the lines wait for the typed cells; cells that were refused are said
  // first ("2 cells are not saved: line 3 Size …": without them, or go back). A tab of this draft leaves the lines too.
  const linesDoor = useSettledLines()
  const { settled, goToNew } = linesDoor
  useLeaveLines(linesDoor, (href) => router.push(href, { scroll: false }))

  // ── the first input makes the draft (for the picked customer) ─────────────────────────────────────────────────────────
  const making = useRef<Promise<DraftRecord> | null>(null)
  const saveHeaderNow = useRef<(field?: HeaderField) => Promise<boolean>>(() => Promise.resolve(true))
  const ensureDraft = useCallback(
    (first: { subject?: string; note?: string } = {}): Promise<DraftRecord> => {
      const current = recordRef.current
      if (current) return Promise.resolve(current)
      if (making.current) return making.current
      if (!companyId || !partyId) return Promise.reject(new Error(t('start.customerHeld')))
      const made = (async () => {
        const next = await createOfficeDraft(api, { companyId, partyId, ...first }, keyFor('create', { partyId, first }))
        apply(next)
        // What was typed while it was being made stays, as on the customer's page: the answer holds the words of the moment it was asked with.
        setHeader((typed) => headerOnDraft(typed, next.request, 'made'))
        headerRef.current = headerOnDraft(headerRef.current, next.request, 'made')
        setHeaderErrors({})
        setStale(false)
        setStaleBy(null)
        setUploads([])
        setLoad('ready')
        readOffice(next.request.id)
        onMade(next.request.id)
        // It stays where the first word was typed: on the lines. Gone elsewhere meanwhile: the draft waits among this customer's drafts.
        if (here.current) router.replace(`${officeDraftHref(prefix, next.request.id)}&tab=lines`, { scroll: false })
        return next
      })()
      making.current = made
      made
        .then(() => {
          // A line made it: a reference or a day typed before or meanwhile is saved now. (Made by the head, the head saves the rest itself.)
          if (first.subject === undefined && first.note === undefined) void saveHeaderNow.current()
        })
        .catch(() => undefined)
        .finally(() => {
          making.current = null
        })
      return made
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, companyId, partyId, apply, startFrom, readOffice, router, prefix, onMade],
  )

  const write = useCallback(
    async (name: string, call: (version: number, key: string) => Promise<DraftRecord>, onError?: (error: unknown) => void): Promise<DraftRecord | null> => {
      if (held) return null
      try {
        return await enqueue(async () => {
          const version = recordRef.current!.request.version
          const next = await call(version, keyFor(name, { version, at: name }))
          apply(next)
          setSave({ kind: 'saved', at: next.request.updatedAt })
          return next
        })
      } catch (error) {
        if (onError) onError(error)
        else refused(error)
        return null
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [held, apply, refused],
  )

  // ---- owr-s2-fl2 (full list row 9, the Owner's yes 2026-12-02; prototype rec.js:385 "Add a column…" / "Columns · n…" on any office order
  // it may edit, oplus.js:100-119 the window): the customer's own columns on a DRAFT or SENT order — the portal page's ONE window and port
  // (lib/order-lines), the office door (the customer named for the list); a value saves at once with its own version, as the portal's.
  const ownPort = useMemo(() => (record && partyId ? ownColumnsPort(api, 'office', partyId) : null), [api, record?.request.id, partyId]) // the request's customer (the office read's party, line ~210)
  const [ownWin, setOwnWin] = useState<{ columns: OwnColumn[] | null; busy: boolean; refused: string | null } | null>(null)
  const readColumns = () =>
    ownPort
      ? ownPort
          .list()
          .then((columns) => setOwnWin((now) => (now ? { ...now, columns } : now)))
          .catch(() => setOwnWin((now) => (now ? { ...now, columns: [], refused: t('refusal.other') } : now)))
      : Promise.resolve()
  const switchColumns = async (ids: string[], dropValues: boolean) => {
    const current = recordRef.current
    if (!current || !ownPort) return
    setOwnWin((now) => (now ? { ...now, busy: true, refused: null } : now))
    let failed: string | null = null
    await write(`columns:${ids.join(',')}:${dropValues}`, (version, key) => ownPort.useOnRequest(current.request.id, { version, columnIds: ids, ...(dropValues ? { dropValues: true } : {}) }, recordSchema, key), (error) => {
      failed = refusalWords(error)
    })
    setOwnWin((now) => (now ? { ...now, busy: false, refused: failed } : now))
  }
  // ---- end owr-s2-fl2 row 9

  // ---- owr-s2-fl4 (full list row 10): Restrict on the floor of the Draft / Sent order (POST /sales/order-requests/:id/restrict), then
  // the office read again (who restricted it and when).
  const [restrictBusy, setRestrictBusy] = useState(false)
  const restrictOrder = (restricted: boolean) => {
    const current = recordRef.current
    if (!current || held) return
    setRestrictBusy(true)
    void write(`restrict:${restricted}`, (version, key) => restrictRequest(api, current.request.id, { version, restricted }, key))
      .then(() => readOffice(current.request.id))
      .finally(() => setRestrictBusy(false))
  }
  // ---- end owr-s2-fl4 row 10

  // ---- owr-s2-f1 (finish row 3; prototype rec.js:104 + core.js:746 designHelp): Give the graphics to the designer — ONE press: the request
  // goes to its customer's Factory designer (POST /sales/orders/designer, no person), then the band again (withDesigner: the band's HELP).
  const [giveBusy, setGiveBusy] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null })
  const giveDesigner = () => {
    const current = recordRef.current
    if (!current || giveBusy.busy) return
    setGiveBusy({ busy: true, problem: null })
    giveToCustomersDesigner(api, { kind: 'REQUEST', id: current.request.id })
      .then(() => {
        setGiveBusy({ busy: false, problem: null })
        readOffice(current.request.id)
      })
      .catch((error: unknown) => setGiveBusy({ busy: false, problem: isApiError(error) && error.message ? error.message : 'give.failed' }))
  }
  // ---- end owr-s2-f1

  // ── the header (the mail, Date and delivery) ──────────────────────────────────────────────────────────────────────────
  const saveHeader = useCallback(
    (field?: HeaderField): Promise<boolean> => {
      const current = recordRef.current
      const typed = headerRef.current
      if (!current) {
        const subject = typed.subject.trim()
        const note = typed.note.trim()
        // A reference or a day makes no draft by itself; while one is being made it waits for it, and is saved then.
        if ((subject === '' && note === '' && making.current === null) || held || !partyId) return Promise.resolve(true)
        setSave({ kind: 'saving' })
        return ensureDraft({ ...(subject ? { subject } : {}), ...(note ? { note } : {}) })
          .then((next) => {
            setSave({ kind: 'saved', at: next.request.updatedAt })
            return saveHeaderNow.current()
          })
          .catch((error: unknown) => {
            setSave({ kind: 'failed', reason: refusalWords(error) })
            refused(error)
            return false
          })
      }
      // owr-s2-27b (the lead's decision (a)): a SENT order's page draws no head field any more (its Lines tab is the order page's face, its
      // header reads on Overview); its subject and wanted day are typed in the orders sheet's cells (the design's `can`).
      if (current.request.status !== 'DRAFT') return Promise.resolve(true)
      const fields: HeaderField[] = field ? [field] : HEADER_FIELDS
      const errors = Object.fromEntries(fields.flatMap((name) => {
        const key = headerProblem(name, typed, today)
        return key ? [[name, key]] : []
      })) as Partial<Record<HeaderField, string>>
      setHeaderErrors((before) => {
        const next = { ...before }
        for (const name of fields) delete next[name]
        return { ...next, ...errors }
      })
      const body = headerChanges(headerDraftOf(current.request), typed, field)
      for (const name of Object.keys(errors) as HeaderField[]) delete body[name]
      if (Object.keys(body).length === 0) return Promise.resolve(Object.keys(errors).length === 0)
      setSave({ kind: 'saving' })
      return write(`head:${JSON.stringify(body)}`, (version, key) => {
        // Its turn may come after another save of the same words: what is there already is not sent again.
        const now = recordRef.current!
        const left = headerChanges(headerDraftOf(now.request), typed, field)
        return Object.keys(body).some((name) => name in left) ? port.header(current.request.id, { version, ...body }, key) : Promise.resolve(now)
      }, (error) => {
        // Refused: it is not saved, and "Try again" stands beside it.
        setSave({ kind: 'failed', reason: refusalWords(error) })
        refused(error)
      }).then((next) => {
        // One field went: what the server refused before is sent again with the rest, so a good save never hides it.
        if (next && field) void saveHeaderNow.current()
        return next !== null
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [held, partyId, ensureDraft, write, port, today],
  )
  saveHeaderNow.current = saveHeader

  // Session 2 PR 2: the draft holds 50 files at most (the grid's files window says so).
  const fileCap = record ? filesAddHeld(record.request, { preview: false, offline: false, busy: false }) : null

  // ── the products table ────────────────────────────────────────────────────────────────────────────────────────────────
  const rowOf = (rowId: string) => (recordRef.current ? productRowsOf(recordRef.current.request, locale).find((row) => row.id === rowId) : undefined)
  const writeRow = async (rowId: string, fields: CustomLineFields, onError?: (error: unknown) => void): Promise<DraftRecord | null> => {
    const current = recordRef.current
    const row = rowOf(rowId)
    if (held || !current || !row) return null
    const name = `row:${rowId}:${JSON.stringify(fields)}`
    return row.catalogue
      ? write(name, (version, key) => port.changeLine(current.request.id, rowId, { version, ...(fields.colourwayId ? { colourwayId: fields.colourwayId } : {}), ...(fields.sizes ? { sizes: fields.sizes } : {}), ...(fields.sizing !== undefined ? { sizing: fields.sizing } : {}), ...(fields.choices !== undefined ? { choices: fields.choices } : {}) }, key), onError)
      : write(name, (version, key) => port.changeCustomLine(current.request.id, rowId, { version, ...fields }, key), onError)
  }
  const remove = (rowId: string) => {
    const id = recordRef.current?.request.id
    if (id) void write(`remove:${rowId}`, (version, key) => port.removeLine(id, rowId, version, key))
  }
  /**
   * Session 2 PR 2 — THE grid's door to the server: many rows in one write (`PUT …/rows`), an answer per row; the first one makes the
   * draft. null: the call itself failed (the page's banner says why).
   */
  const saveRows: SaveGridRows = async (gridRows, lineLayout) => {
    if (held) return null
    const current = await ensureDraft().catch((error: unknown) => {
      refused(error)
      return null
    })
    if (!current) return null
    let verdicts: RowVerdict[] | null = null
    const next = await write(`rows:${JSON.stringify({ rows: gridRows, lineLayout })}`, async (version, key) => {
      const { rows: answered, ...after } = await port.saveRows(current.request.id, { version, rows: [...gridRows], ...(lineLayout !== undefined ? { lineLayout } : {}) }, key)
      verdicts = answered
      return after
    })
    return next ? verdicts : null
  }
  /**
   * PR 4 (O2: a draft and a sent order save at once) — the factory's price of one line, through the Prices sheet's route: only the line's
   * own version moves, so the lines are read again after it. Back to nothing: the customer's agreed price counts again.
   */
  const saveFactoryPrice: SaveFactoryPrice = (lineId, price) =>
    enqueue(async () => {
      const current = recordRef.current
      const line = current ? [...current.request.lines, ...customLinesOf(current.request)].find((entry) => entry.id === lineId) : undefined
      if (held || !current || !line) return held ?? t('refusal.other')
      const at = { orderId: current.request.id, version: line.version }
      try {
        await (price === null ? backToAgreed(api, lineId, at) : setOurPrice(api, lineId, { ...at, price }))
      } catch (error) {
        if (kindOf(error) === 'conflict') refused(error)
        return refusalWords(error)
      }
      await port.read(current.request.id).then(apply, () => setStale(true))
      return null
    })
  const openPieces = (rowId: string) => {
    const row = rowOf(rowId)
    if (!row) return
    setPiecesWin({ rowId, ...piecesOpenOf(row), busy: false, failed: null }) // od-fx8 W-15: on what the row holds
  }
  const savePieces = async () => {
    const win = piecesWin
    const row = win ? rowOf(win.rowId) : undefined
    if (!win || !row || win.busy) return
    let fields: CustomLineFields | null = null
    if (win.mode === 'SIZES' && row.catalogue) fields = { sizes: sizesBody(row.offered, win.cells) }
    else if (win.mode === 'NONE') fields = row.catalogue ? { sizes: [] } : { byPerson: false, quantity: null, sizes: [] }
    else if (win.mode === 'PEOPLE') fields = row.pieces.mode === 'PEOPLE' || row.sizing === 'MADE_TO_MEASURE' ? null : { byPerson: true }
    else if (win.mode === 'TOTAL') {
      const text = win.total.trim()
      const total = /^\d+$/.test(text) ? Number(text) : Number.NaN
      if (text !== '' && (!Number.isInteger(total) || total < 1 || total > CUSTOM_LINE_LIMITS.total)) {
        setPiecesWin({ ...win, failed: t('draftPage.customLine.problem.total') })
        return
      }
      fields = { byPerson: false, quantity: text === '' ? null : total, sizes: [] }
    }
    if (!fields) {
      setPiecesWin(null)
      return
    }
    setPiecesWin({ ...win, busy: true, failed: null })
    let failed: string | null = null
    const next = await writeRow(win.rowId, fields, (error) => {
      failed = refusalWords(error)
      if (kindOf(error) === 'conflict') setStale(true)
    })
    if (next) setPiecesWin(null)
    else setPiecesWin((now) => (now ? { ...now, busy: false, failed: failed ?? t('refusal.other') } : now))
  }
  const writeChoices = async (rowId: string, choices: DraftChoice[]) => {
    setOptionsWin((now) => (now ? { ...now, busy: true, failed: null } : now))
    let failed: string | null = null
    const next = await writeRow(rowId, { choices }, (error) => {
      failed = refusalWords(error)
    })
    setOptionsWin((now) => (now ? { ...now, busy: false, failed: next ? null : (failed ?? t('refusal.other')) } : now))
    return next !== null
  }

  // ── people (a custom size's roster) ───────────────────────────────────────────────────────────────────────────────────
  const openPerson = (lineId: string, personId: string | null = null) => {
    const line = recordRef.current ? customLinesOf(recordRef.current.request).find((entry) => entry.id === lineId) : undefined
    if (!line) return
    const found = personId ? (line.people.find((entry) => entry.id === personId) ?? null) : null
    setPiecesWin(null)
    setPerson({ lineId, personId: found?.id ?? null, draft: personDraftOf(found), showProblems: false, busy: false, failed: null })
  }
  const savePerson = async () => {
    const current = recordRef.current
    if (!current || !person || person.busy) return
    const sheets = draftFilesOf(current.request).sheets
    if (Object.keys(personProblems(person.draft, sheets)).length > 0) {
      setPerson({ ...person, showProblems: true })
      return
    }
    const line = customLinesOf(current.request).find((entry) => entry.id === person.lineId)
    const found = person.personId ? line?.people.find((entry) => entry.id === person.personId) : undefined
    const changes = found ? personChanges(found, person.draft) : null
    if (!line || (changes && Object.keys(changes).length === 0)) {
      setPerson(null)
      return
    }
    setPerson({ ...person, busy: true, failed: null })
    let failed: string | null = null
    const body = personBody(person.draft)
    const next =
      found && changes
        ? await write(`person:${found.id}:${JSON.stringify(changes)}`, (version, key) => port.changePerson(current.request.id, line.id, found.id, { version, ...changes }, key), (error) => (failed = refusalWords(error)))
        : await write(`person:new:${line.id}:${JSON.stringify(body)}`, (version, key) => port.addPeople(current.request.id, line.id, { version, people: [body] }, key), (error) => (failed = refusalWords(error)))
    if (next) setPerson(null)
    else setPerson((now) => (now ? { ...now, busy: false, failed: failed ?? t('refusal.other') } : now))
  }

  // ── files (the mail's Attachments, a row's files, the Logo mark) ──────────────────────────────────────────────────────
  const failureOf = (error: unknown): string => {
    if (error instanceof StoreError) return tc('files.failed.store')
    if (!isApiError(error)) return tc('files.failed.network')
    const refusal = error.issues.find((issue) => issuePath(issue).replace(/\./g, '/').startsWith('refusal/'))
    return refusal?.message ?? refusalWords(error)
  }
  const addFiles = async (part: DraftFilePart, list: readonly File[], lineId: string | null = null) => {
    if (list.length === 0 || held) return
    const current = await ensureDraft().catch((error: unknown) => {
      refused(error)
      return null
    })
    if (!current) return
    await sendDraftFiles({ port, request: current.request, part, lineId, files: list, onRows: setUploads, words: { full: t('draftPage.files.full'), problem: tc, failure: failureOf } })
    const next = await port.read(current.request.id).catch(() => null)
    if (next) apply(next)
  }
  // "They wrote a mail…": the customer's mail stands in the draft's chat as their words, its files among the draft's, and what is still empty is filled
  // from it. The draft is made first, if there is none; the window opens on it.
  const bringsMail = session.permissions.includes('threads.post') && !isDesigner(session.permissions)
  const [mailWanted, setMailWanted] = useState<{ readonly file: File | undefined } | null>(null)
  const mailParty = office?.request.party ?? customers.rows.filter((row) => row.id === partyId).map((row) => ({ id: row.id, name: row.label.slice(row.label.indexOf(' · ') + 3) }))[0]
  const mailKey = useMemo(() => ({ type: 'PortalOrderRequest', id: record?.request.id ?? '' }), [record?.request.id])
  const brought = useBroughtMail({
    api,
    record: mailKey,
    party: mailParty ? { id: mailParty.id, name: mailParty.name } : null,
    partyHref: mailParty && session.permissions.includes('parties.view') ? `${prefix}/sales/customers/${encodeURIComponent(mailParty.id)}` : null,
    companyId,
    // Its files are among the draft's now: read as it is, after what is being saved, so what stands in the fields stays.
    onDone: () => {
      const id = recordRef.current?.request.id
      if (id) void enqueue(() => port.read(id)).then(apply, () => undefined)
    },
    onPutIn: (mail) => {
      const before = { subject: headerRef.current.subject, note: headerRef.current.note }
      const put = (values: Pick<HeaderDraft, 'subject' | 'note'>) => {
        headerRef.current = { ...headerRef.current, ...values }
        setHeader((now) => ({ ...now, ...values }))
        void saveHeader()
      }
      const filled = filledFrom(headerRef.current, mail, { subject: SUBJECT_MAX, note: NOTE_MAX })
      put(filled)
      return () => put(emptiedAgain(headerRef.current, filled, before))
    },
  })
  const bringMail = async (file?: File) => {
    if (held) return
    const made = await ensureDraft().catch((error: unknown) => void refused(error))
    if (made) setMailWanted({ file })
  }
  const openMail = brought.open
  useEffect(() => {
    if (!mailWanted || mailKey.id === '') return
    setMailWanted(null)
    openMail(mailWanted.file)
  }, [mailWanted, mailKey, openMail])
  const removeFile = (file: DraftFile) => {
    const id = recordRef.current?.request.id
    if (id) void write(`removeFile:${file.id}:${file.version}`, (_version, key) => port.removeFile(id, file.id, file.version, key))
  }
  const gridFiles = useDraftFiles({
    api,
    route: record ? requestPreviewsRoute(record.request.id) : null,
    request: record?.request ?? null,
    held: held !== null,
    routes: officeFileRoutes(api),
    onTakeOut: removeFile,
    again: () => {
      const id = recordRef.current?.request.id
      return id ? write('files:read', () => port.read(id)) : Promise.resolve()
    },
    failure: failureOf,
  })
  const markLogo = (file: DraftFile, on: boolean) => {
    const id = recordRef.current?.request.id
    if (id) void write(`logo:${file.id}:${on}`, (version, key) => port.markFile(id, file.id, { version, part: on ? 'LOGO' : 'REFERENCE' }, key))
  }

  // ── Confirm (send if still a draft + the existing accept, ONE office command) ────────────────────────────────────────
  // owb-of5 step 4: the ONE window's hook (the sheet and Incoming mount the same window through ConfirmOrderWindow): the promised day,
  // a line without a product held (A-5); after it, the draft is read again and the page says what was made.
  const confirmed = useConfirmUndo()
  const confirmOrder = useConfirmOrder({
    api,
    record,
    companyId,
    customerId: partyId,
    mayMake: may('product.styles.manage'),
    locale,
    today,
    send: (body) => {
      const current = recordRef.current!
      return enqueue(() => confirmDraft(api, current.request.id, { version: recordRef.current!.request.version, ...body }, keyFor('confirm', { id: current.request.id, body })))
    },
    onDone: (made) => {
      if (made.as === 'ORDER' && made.salesOrderId !== null) {
        // The order's own page, with the message and its Undo at its foot; only what the order made has to say is read here first.
        confirmed({ orderId: made.salesOrderId, number: made.number, told: made.told, confirmed: made.confirmed, waitsFor: made.waitsFor })
        if (!here.current) return
        if (made.warnings.length + made.dropped.length === 0) return router.replace(`${prefix}/sales/orders/${encodeURIComponent(made.salesOrderId)}`)
      }
      // An offer made from our own draft: its page is where it is looked at and sent.
      if (made.as === 'QUOTE' && made.quoteId && recordRef.current?.request.status === 'DRAFT' && made.warnings.length + made.dropped.length === 0 && may('quotes.view')) {
        if (here.current) router.replace(`${prefix}/sales/quotes/${encodeURIComponent(made.quoteId)}`)
        return
      }
      setDone(made)
      const id = recordRef.current?.request.id
      if (id)
        void port
          .read(id)
          .then(apply)
          .catch(() => undefined)
    },
    // gh-s1-quote (D6): a refusal said the draft changed meanwhile — read again, so the next Confirm sends its new version.
    onReread: () => {
      const id = recordRef.current?.request.id
      if (id)
        void port
          .read(id)
          .then(apply)
          .catch(() => undefined)
    },
  })
  const confirm = confirmOrder.state
  // ---- owb-of6 (lead S2, shared-asks 09:04): `/sales/orders/new?draft=<id>&confirm=1` — the orders sheet's "Confirm the order…" lands
  // here and the ONE Confirm window opens on arrival, once, for one who may confirm (the office read's may.confirm, else orders.manage)
  // on a Draft or Sent order; the term then leaves the address (a reload does not open it again). Anyone else: the draft page only.
  const confirmAsked = search?.get('confirm') === '1'
  const arrivedConfirm = useRef(false)
  useEffect(() => {
    if (!confirmAsked || arrivedConfirm.current || load !== 'ready' || !record) return
    if (record.request.status !== 'DRAFT' && record.request.status !== 'SENT') return
    const mayConfirm = office ? office.may.confirm ?? manages : null
    if (mayConfirm === null) return // the office read is not in yet: wait for it
    arrivedConfirm.current = true
    const next = new URLSearchParams(window.location.search)
    next.delete('confirm')
    // Nothing is ordered on it yet: its lines, not a window that can only say no.
    if (saysNothing(productRowsOf(record.request))) next.set('tab', 'lines')
    else if (mayConfirm) confirmOrder.actions.onOpen?.()
    router.replace(`${window.location.pathname}${next.toString() ? `?${next.toString()}` : ''}`, { scroll: false })
  }, [confirmAsked, load, record, office, manages, confirmOrder.actions, router])
  // ---- end owb-of6

  // ---- owr-s2-ov1c (BLOCKS A3): `/sales/orders/new?draft=<id>&from=<request number>[&again=1]` — a request's "Make order" lands here:
  // ONE notice, once, when the draft is read ("Draft order started from INQ-…", or "INQ-… has its draft order already"); the terms
  // then leave the address (a reload says it no more).
  const fromRequest = search?.get(DRAFT_FROM_TERM) ?? null
  const againAsked = search?.get(DRAFT_AGAIN_TERM) === '1'
  const arrivedFrom = useRef(false)
  useEffect(() => {
    if (!fromRequest || arrivedFrom.current || load !== 'ready' || !record) return
    arrivedFrom.current = true
    setNotice(ti(againAsked ? 'order.again' : 'order.started', { number: fromRequest }))
    const next = new URLSearchParams(window.location.search)
    next.delete(DRAFT_FROM_TERM)
    next.delete(DRAFT_AGAIN_TERM)
    router.replace(`${window.location.pathname}${next.toString() ? `?${next.toString()}` : ''}`, { scroll: false })
  }, [fromRequest, againAsked, load, record, ti, router])
  // ---- end owr-s2-ov1c

  // ── Design work: Make style draft (today's Incoming window) ───────────────────────────────────────────────────────────
  const styleAnswer = useRef<((made: { id: string; name: string } | null) => void) | null>(null)
  const answerStyle = (made: { id: string; name: string } | null) => {
    styleAnswer.current?.(made)
    styleAnswer.current = null
  }
  /** New… in the grid's product list: the window "A new product" of the products, with the typed name and this customer; what it makes goes on the row. */
  const newProduct = useNewProduct({
    companyId,
    brands: may('parties.view'),
    onChanged: () => undefined,
    onMade: (id, name) =>
      void readCustomerStyles()
        .then(setStyles, () => undefined)
        .then(() => answerStyle({ id, name })),
    onCancel: () => answerStyle(null),
  })
  const newStyleFor = async (typed: string): Promise<{ id: string; name: string } | null> => {
    const current = await ensureDraft().catch((error: unknown) => {
      refused(error)
      return null
    })
    if (!current) return null
    answerStyle(null)
    // A draft that begins with this line is not read yet: its customer is named as the list of the customers names them.
    const customer = office?.request.party.name ?? band?.party.name ?? customers.rows.find((row) => row.id === partyId)?.label ?? ''
    newProduct.open({ name: typed.trim(), customer: partyId ? { id: partyId, name: customer } : null })
    return new Promise((resolve) => {
      styleAnswer.current = resolve
    })
  }
  const openStyle = (name?: string) => {
    const current = recordRef.current
    if (!current || !companyId) return
    const called = (name ?? draftTitleOf(current.request, t, locale)).slice(0, 200)
    setStyleWin({ draft: { code: codeFromName(called), name: called, productType: '', sizeScaleId: '', season: '', fileIds: [] }, scales: { status: 'loading' }, busy: false, failed: null })
    readScales(companyId)
  }
  const readScales = (company: string) => {
    // The only size list there is is the one it takes.
    listScales(api, company)
      .then((value) => setStyleWin((now) => (now ? { ...now, scales: { status: 'ready', value }, draft: { ...now.draft, sizeScaleId: now.draft.sizeScaleId || (value.length === 1 ? value[0]!.id : '') } } : now)))
      .catch(() => setStyleWin((now) => (now ? { ...now, scales: { status: 'error', problem: 'styleDraft.scalesFailed' } } : now)))
  }
  const styleHeld = (draft: StyleDraftDraft): string | null => (!STYLE_CODE.test(draft.code.trim().toUpperCase()) ? 'styleDraft.held.code' : !draft.productType ? 'styleDraft.held.type' : !draft.sizeScaleId ? 'styleDraft.held.scale' : null)
  const sendStyle = async () => {
    const current = recordRef.current
    if (!current || !styleWin || styleWin.busy || styleHeld(styleWin.draft)) return
    const draft = styleWin.draft
    const body = { code: draft.code.trim().toUpperCase(), ...(draft.name.trim() ? { name: draft.name.trim() } : {}), productType: draft.productType, ...(draft.sizeScaleId ? { sizeScaleId: draft.sizeScaleId } : {}), ...(draft.season.trim() ? { season: draft.season.trim() } : {}), fileIds: [...draft.fileIds] }
    setStyleWin({ ...styleWin, busy: true, failed: null })
    try {
      // A code made from the name that is taken: the next one (-2 to -9), as "A new product" does. A typed code is the person's own.
      const fromName = body.code === codeFromName(draft.name)
      const make = async (attempt: number): Promise<Awaited<ReturnType<typeof makeDraftStyle>>> => {
        const tried = { ...body, code: codeTry(body.code, attempt) }
        try {
          return await makeDraftStyle(api, current.request.id, { version: recordRef.current!.request.version, ...tried }, keyFor('style', tried))
        } catch (error) {
          if (fromName && attempt < CODE_TRIES && isApiError(error) && error.kind === 'conflict' && /taken/i.test(error.english)) return make(attempt + 1)
          throw error
        }
      }
      const made = await enqueue(() => make(1))
      setStyleWin(null)
      setStyles((now) => [...(now ?? []), { id: made.styleId, code: made.code, name: draft.name.trim() || made.code, ownLabel: true, status: 'DRAFT', brand: partyId ? { id: partyId } : null, productType: draft.productType }])
      readOffice(current.request.id)
      const next = await port.read(current.request.id).catch(() => null)
      if (next) apply(next)
      answerStyle({ id: made.styleId, name: draft.name.trim() || made.code })
    } catch (error) {
      setStyleWin((now) => (now ? { ...now, busy: false, failed: refusalWords(error) } : now))
    }
  }

  // ── live: the customer and colleagues write this draft too ───────────────────────────────────────────────────────────
  const dirty = headerDirty(headerDraftOf(recordRef.current?.request ?? null), header) || piecesWin?.typed === true || person?.typed === true || uploads.some((row) => row.state === 'uploading')
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const recheck = useCallback(() => {
    const current = recordRef.current
    if (!current || current.request.status !== 'DRAFT' || isThrownAway(current.request.id)) return
    port
      .read(current.request.id)
      .then((next) => {
        const now = recordRef.current
        if (next.request.version === now?.request.version) return
        // Asked when the answer is here: who began to type meanwhile keeps their letters.
        if (dirtyRef.current || headerDirty(headerDraftOf(now?.request ?? null), headerRef.current)) setStale(true)
        else {
          apply(next)
          startFrom(next)
        }
      })
      .catch(() => undefined)
  }, [port, apply, startFrom])
  const answeredMeanwhile = useRef(false)
  const confirmOpen = confirm !== null
  useEffect(() => {
    if (confirmOpen || !answeredMeanwhile.current) return
    answeredMeanwhile.current = false
    void read()
  }, [confirmOpen, read])
  /** N14, N9 (owner round 2026-12-17, Session 3): what waits, the message and who chose the picture — laid on the page, never under typed work. */
  const rereadFacts = useCallback(() => {
    const id = recordRef.current?.request.id
    if (!id) return
    port
      .read(id)
      .then((next) => setRecord((known) => (known && known.request.id === next.request.id ? { ...known, request: withPageFacts(known.request, next.request) } : known)))
      .catch(() => undefined)
  }, [port])
  useLiveBus(
    {
      onChange: (change) => {
        const current = recordRef.current
        // N9, N14 (Session 3): another picture was chosen, or what waits moved (an ask about this order) — those facts alone are read again.
        if (current && pictureSetSeen('office', change)?.id === current.request.id) {
          readOffice(current.request.id)
          rereadFacts()
        } else if (current && current.request.status !== 'DRAFT' && (change.fields.requestId === current.request.id || change.fields.recordId === current.request.id)) rereadFacts()
        if (!current || !change.type.startsWith('portal_order_request.') || change.fields.requestId !== current.request.id) return
        // A colleague answered it, the no was taken back, or the customer took it back: the page says so, and offers no answer twice. Never under
        // the open Confirm window: its press is told, and the page is read when it closes.
        if (current.request.status !== 'DRAFT' && DECISIONS.has(change.type)) {
          if (confirm) answeredMeanwhile.current = true
          else void read()
          return
        }
        if (typeof change.fields.version === 'number' && change.fields.version <= current.request.version) return
        recheck()
      },
      onReconnect: () => {
        recheck()
        if (recordRef.current && recordRef.current.request.status !== 'DRAFT') rereadFacts()
      },
    },
    record !== null,
  )

  const mayStyles = office?.may.styleDraft ?? may('product.styles.manage')
  // The Prices sheet's own rule for our price on a line (MONEY WALL: the price right first).
  const mayTypePrice = manages && may('money.price') && may('pricelists.view')
  const rows = record ? productRowsOf(record.request, locale) : []
  // ---- owb-of5 step 1: the band's picture — the batch read of a portal order's picture; Save for who may (the band's may.picture,
  // else orders.manage: sales and the owner, never the designer); the draft's references and logos that may be its picture.
  const pictureRead = useMemo(() => pictureReader(api), [api])
  const requestId = record?.request.id ?? null
  // Session 2 PR 4: History of one line (the request's log, the rows that name it).
  const lineHistory = useMemo(() => (requestId ? (lineId: string) => orderLogReader(api, orderLogPath('office', 'request', requestId), lineId) : null), [api, requestId])
  const mayPicture = band ? band.may.picture : manages
  const pictureSave = useMemo(() => (requestId && mayPicture ? orderPictureSaver(api, orderPicturePath('office', 'request', requestId)) : null), [api, requestId, mayPicture])
  // owr-s2-13 (step 3; P/oplus.js coverModal): "Choose an image or a PDF…" — a reference of the request (the draft's own upload, orders.manage
  // as every draft write), then used at once; the draft is read again so the file shows among the references.
  const pictureUpload = useMemo(() => (requestId && pictureSave ? draftPictureUpload(port, requestId, () => readOffice(requestId)) : null), [port, requestId, pictureSave, readOffice])
  const pictureChoices: PictureChoice[] = record
    ? [...draftFilesOf(record.request).references, ...draftFilesOf(record.request).logos]
        .filter((file) => file.originalName !== null && (file.contentType.startsWith('image/') || file.contentType === 'application/pdf'))
        .map((file) => ({ fileId: file.id, name: file.originalName!, kind: pictureKindOf({ type: file.contentType, name: file.originalName! }), small: null }))
    : []
  // ---- end owb-of5
  const piecesRow = piecesWin ? rows.find((row) => row.id === piecesWin.rowId) : undefined
  const optionsRow = optionsWin ? rows.find((row) => row.id === optionsWin.rowId) : undefined

  // The draft's office thread (office notes allowed; the customer reads its messages in the portal), docked by the record frame.
  // owr-s2-42 (item 3, look round 8 S2-17; prototype chat.js:28 `${officeNo(o)} · ${o.subject || 'New order'}`): the order chat's title is the
  // band's — "SEED-RQ-0001 · New order" through the ONE rule (order-title), never the first line's style; a draft "Draft order · …" (D7).
  const flow = useFlowWords()
  const title = record ? requestTitleOf(requestHeadOf(band, record.request), { draft: flow('owr.band.draft') }) : ''
  const thread = record ? <OfficeRecordThread docked goesOn={record.request.salesOrder && { ...record.request.salesOrder, href: `${prefix}/sales/orders/${encodeURIComponent(record.request.salesOrder.id)}` }} record={{ type: 'PortalOrderRequest', id: record.request.id, companyId: null }} title={title} recordLabel={title} party={office ? { id: office.request.party.id, name: office.request.party.name } : null} partyRole="customer" /> : null
  // ---- owr-s1-r5-3 (no-stops row 5; P rec.js:505-510, office.js:62): the design — its state, Send the design for approval, the open request
  // Decide for <customer>… records the yes for. The question names the order by its number, a draft by its subject (or "Draft order").
  const design = useRequestDesign({
    api,
    permissions: session.permissions,
    requestId: record?.request.id ?? null,
    status: record?.request.status ?? null,
    band,
    partyId: band?.party.id ?? office?.request.party.id ?? null,
    words: requestHeadOf(band, record?.request).number ?? requestHeadOf(band, record?.request).subject ?? flow('owr.band.draft'),
  })
  // ---- end owr-s1-r5-3

  // ---- owr-s2-fl1 (full list row 1; S4's "+" on a DRAFT / SENT row of the Prices sheet): `?draft=<id>&add=1` goes ONCE to the grid's
  // first empty row, where the next line is typed — on a DRAFT for who keeps it (orders.manage), on a SENT order for who may change it (the
  // confirm right, as `sentAdds` below); anything else: the page only. Then `add` leaves the address (lib/order-draft/add-door.ts).
  const addAsked = search?.get(ADD_TERM) ?? null
  const addDone = useRef(false)
  useEffect(() => {
    if (addDone.current) return
    const status = record?.request.status ?? null
    const door = draftAddDoorOf(addAsked, load === 'loading' ? 'reading' : record ? 'read' : 'failed', status === 'DRAFT' ? manages : status === 'SENT' ? (office?.may.confirm ?? manages) : false)
    if (!door) return
    addDone.current = true
    if (door === 'open') goToNew()
    // The grid stands on Lines (the Prices sheet's "+" names no tab).
    router.replace(door === 'open' && draftId ? `${officeDraftHref(prefix, draftId)}&tab=lines` : withoutAddTerm(window.location.href), { scroll: false })
  }, [addAsked, load, record, office, manages, router, goToNew, prefix, draftId])
  // ---- end owr-s2-fl1 row 1
  // ---- N14, N15, N32 (owner round 2026-12-17, Session 3): the message card, "not read" and "Things that wait" of a Draft / Sent order — the
  // confirmed order's own parts; a row opens this page's Files or Changes tab (a tab this reader has), else its words.
  const tabsOfReader = useMemo(() => recordTabs(abilitiesOf(session.permissions)).filter((tab) => BEFORE_CONFIRM_TABS.includes(tab)), [session.permissions])
  const toTab = useCallback((tab: RecordTab) => (requestId ? router.replace(`${officeDraftHref(prefix, requestId)}${tab === 'overview' ? '' : `&tab=${tab}`}`, { scroll: false }) : undefined), [router, prefix, requestId])
  // The price of a sent order: its window over the page, for who sets prices.
  const { open: setPrice, window: priceWindow } = useSetPrice({ kind: 'REQUEST', recordId: record?.request.status === 'SENT' ? record.request.id : null, permissions: session.permissions, onDone: () => void read() })
  /** The product whose price is typed over this page. */
  const [priceOf, setPriceOf] = useState<string | null>(null)
  const waitDoors = useMemo(() => {
    // Before the Confirm there are three tabs; a question to the customer stands in "Before the work starts" on the Overview.
    return { ...officeWaitDoorsOf({ tabs: tabsOfReader, toTab, openRequest: null, setPrice, quoteHref: session.permissions.includes('quotes.view') ? (quoteId) => `${prefix}/sales/quotes/${encodeURIComponent(quoteId)}` : null }), APPROVAL: () => ({ run: () => toTab('overview') }) }
  }, [tabsOfReader, toTab, setPrice, session.permissions, prefix])
  const page = useOrderPage({
    api,
    kind: 'REQUEST',
    id: draftId ?? '',
    facts: record?.request ?? null,
    seen: record !== null && record.request.status !== 'DRAFT',
    customer: office?.request.party.name ?? null,
    factory: session.company?.name ?? null,
    permissions: session.permissions,
    search,
    doors: waitDoors,
    onAllChanges: null, // what changed begins with the Confirm
  })
  // ---- end N14
  // "Before the work starts": the four things of an order that is not confirmed yet, each with who has it.
  const piecesNow = useMemo(() => (record ? requestPiecesOf(record.request, t, mayStyles) : null), [record, t, mayStyles])
  /** A sent order is named by its number wherever something is said about it. */
  const sentNumber = (of: DraftRecord): string => requestHeadOf(band, of.request).number ?? (of.request.customerRef ?? draftTitleOf(of.request, t))
  const beforeWork =
    record && requestId && piecesNow && (record.request.status === 'DRAFT' || record.request.status === 'SENT') ? (
      <BeforeWorkCard
        requestId={record.request.id}
        customer={office?.request.party.name ?? band?.party.name ?? ''}
        version={`${record.request.version}:${band?.version ?? 0}:${design.model?.state ?? ''}:${design.model?.withOffice === true}:${officeRead}`}
        pieces={piecesNow}
        linesHref={`${officeDraftHref(prefix, record.request.id)}&tab=lines`}
        holdHref={band?.customerOnHold && office ? `${prefix}/sales/customers/${encodeURIComponent(office.request.party.id)}?tab=terms` : null}
        setPrice={setPrice}
        look={design.model?.send ? { held: design.model.send.held, onLook: design.model.send.onSend } : null}
        onChanged={() => {
          design.reread()
          readOffice(record.request.id)
        }}
      />
    ) : record?.request.status === 'REFUSED' ? (
      <RefusedBack requestId={record.request.id} version={record.request.version} number={sentNumber(record)} reason={record.request.refuseReason ?? null} onDone={() => void read()} />
    ) : null
  // Its own read of this order names the customer, what this person may do and who answered it.
  const own = office && record && office.request.id === record.request.id ? office : null
  const refuse = useRefuseOrder(
    record
      ? {
          requestId: record.request.id,
          number: sentNumber(record),
          customer: own?.request.party.name ?? null,
          offered: record.request.status === 'SENT' && own?.may.refuse === true,
          held,
          // Who and when come with that read; until then (or when it does not come) the page's own read says what happened.
          answered: answeredOf({ status: record.request.status, quote: record.request.quote, salesOrder: record.request.salesOrder, ...(own?.request.status === record.request.status ? { decidedBy: own.request.decidedBy, decidedAt: own.request.decidedAt } : {}) }),
          refusedWith: record.request.refuseReason ?? null,
          send: (reason, key) => enqueue(() => refuseCatalogueOrder(api, record.request.id, { version: recordRef.current!.request.version, reason }, key)),
          onDone: () => void read(),
        }
      : null,
  )
  const view = (
    <OfficeDraftView
      thread={thread}
      model={{
        prefix,
        load: draftId ? load : 'ready',
        today,
        customer: office ? { id: office.request.party.id, code: office.request.party.code, name: office.request.party.name } : null,
        start: draftId ? null : { customers, partyId, drafts },
        record,
        office,
        header,
        headerErrors,
        save,
        writeHeld: held,
        problem,
        stale,
        staleBy,
        notice,
        styles,
        uploads,
        letter,
        piecesWin: piecesWin && piecesRow ? { ...piecesWin, row: piecesRow } : null,
        optionsWin: optionsWin && optionsRow ? { ...optionsWin, row: optionsRow, addHeld: optionHeld(optionsRow.choices, optionsWin.topic, optionsWin.typed) } : null,
        person,
        confirm,
        confirmLines: confirm ? confirmOrder.lines : null,
        confirmAhead: confirmOrder.ahead,
        styleWin: styleWin ? { ...styleWin, held: styleHeld(styleWin.draft) } : null,
        done,
        band, // owb-of5
        page: record ? page : null, // N14, N15, N32 (Session 3)
        beforeWork,
        refuse: refuse.button,
        offerDoor: may('quotes.view') ? (may('quotes.manage') ? 'NEW' : 'OPEN') : null,
        design: design.model, // owr-s1-r5-3
        // owr-s2-f1 (finish row 3): Give the graphics to the designer — one press (orders.manage, as Add people), then the band again.
        designerGive: record && manages ? { busy: giveBusy.busy, problem: giveBusy.problem, onGive: giveDesigner } : null,
        mayPeople: manages, // owr-s2-38 step 1 (S2-17): People's "+ Add people" — orders.manage, as the confirmed order's People (model.can.manage)
        priceRight: may('money.price'),
        agreedPrices: may('money.price') && may('pricelists.view'), // owr-buildc-f6 (row 20): the confirmed page's rule (LinkedCard: price + pricelists)
        tabs: tabsOfReader, // owr-s2-4 (C-O7): the order page's tabs, by the ONE rule (the designer: no Money, no Shipments)
        picture: record ? { read: pictureRead, save: pictureSave, choices: pictureChoices, upload: pictureUpload /* owr-s2-13 */ } : null, // owb-of5
        mayStyles,
        mayQuote: may('quotes.manage'),
        mayConfirm: (office?.may.confirm ?? manages) && rows.length > 0,
        // owb-of-wf3 (the Owner 2026-11-30 "Follow the design": core.js:496 canEditOrder): a SENT order takes the office's new line —
        // the confirmed order's right (orders.manage over it: the office read's may.confirm, else the session's), as the server asks.
        // owb-of-wf5: and the office changes and takes out its lines (the same right; the lines grid's sentAdds).
        sentAdds: record?.request.status === 'SENT' && (office?.may.confirm ?? manages),
        // owr-s2-fl4 (full list row 10; rec.js:117): Restrict on the floor — a DRAFT for orders.manage, a SENT order for the confirm right
        restrict:
          record && office
            ? { now: office.request.restricted ?? null, may: record.request.status === 'DRAFT' ? manages : record.request.status === 'SENT' ? (office.may.confirm ?? manages) : false, busy: restrictBusy, onRestrict: restrictOrder }
            : null,
      }}
      actions={{
        ...(newcomer.open ? { onNewCustomer: newcomer.open } : {}),
        onCustomer: (id) => {
          setPartyId(id || null)
          setStyles(null)
        },
        onContinue: (id) => void settled('leave').then((go) => (go ? router.push(officeDraftHref(prefix, id)) : undefined)),
        onHeader: (field, value) => {
          setHeader((now) => ({ ...now, [field]: value }))
          headerRef.current = { ...headerRef.current, [field]: value }
          // od-fx12: the draft saves as you type — after a short pause (the first words make the draft), and again on leaving the box.
          if (typingTimer.current) clearTimeout(typingTimer.current)
          typingTimer.current = setTimeout(() => {
            typingTimer.current = null
            void saveHeader(field)
          }, TYPING_PAUSE_MS)
        },
        onHeaderLeave: (field) => void saveHeader(field),
        onReload: () => void read(),
        onRetry: () => {
          setLoad('loading')
          void read()
        },
        onRetrySave: () => void saveHeader(),
        onDismissNotice: () => setNotice(null),
        ...(typesPrices(session.permissions) ? { onPriceOf: setPriceOf } : {}),
        onPictureSaved: () => (recordRef.current ? readOffice(recordRef.current.request.id) : undefined), // owb-of5: the band reads its picture again
        onPeopleChanged: () => (recordRef.current ? readOffice(recordRef.current.request.id) : undefined), // owr-s2-38 step 1: the band's people again
        files: { onFiles: (list) => attach(list, (part, files) => void addFiles(part, files, null)), ...(bringsMail ? { onTheirMail: (file?: File) => void bringMail(file) } : {}), onRemove: removeFile, onLogo: markLogo },
        // Session 2 PR 2: the draft's lines on THE grid — every typed cell and every paste through the batch route; the ⋯ and the windows.
        grid: {
          request: record?.request ?? null,
          saveRows,
          addresses: shipToOptions(record?.addresses ?? [], null),
          customer: office?.request.party.name ?? null,
          note: letter ? null : t('top.messageOnOverview'),
          // PR-25: a product of our range this customer's catalogue does not offer is taken, and said on its Product cell (a warning, R3).
          // What it lacks is said there, where the server knows it, and above the lines with its press.
          holds: saidMissing(officeLineWarningsOf(record?.request, { t, price: () => null, locale }), record?.request.missing ?? [], (entry) => flow(`missing.${entry.what}`, { product: entry.style.name, customer: office?.request.party.name ?? '' }), flow('missing.goOn')),
          onOptions: (rowId) => setOptionsWin({ rowId, topic: '', typed: '', busy: false, failed: null }),
          ...(mayTypePrice ? { saveFactoryPrice } : {}),
          vatOnTop: office?.vatOnTop ?? null,
          readColours,
          ...(lineHistory ? { history: lineHistory } : {}),
          onDoor: linesDoor.onDoor,
          files: {
            onAdd: (rowId, sheets, list) => void addFiles(sheets ? 'SHEET' : 'REFERENCE', list, rowId),
            each: gridFiles,
            uploads,
            sheetsOnly: record?.request.status === 'SENT' ? t('draftPage.files.sentSheets') : null,
            addHeld: held ?? (record && !uploadsOpenOf(record.request) ? filesClosedWords(draftMailName(record.request, t), t) : fileCap ? t(fileCap) : null),
          },
          // New…: the window "A new product", for this customer (the styles right).
          ...(mayStyles ? { newProduct: { open: newStyleFor } } : {}),
        },
        lines: {
          onSizes: openPieces,
          onCopy: (rowId) => {
            const id = recordRef.current?.request.id
            if (id) void write(`copy:${rowId}`, (version, key) => port.copyLine!(id, rowId, version, key))
          },
          onTakeOut: remove,
          onPutBack: (lineId) => {
            const id = recordRef.current?.request.id
            if (id) void write(`putBack:${lineId}`, (version, key) => port.putBackLine!(id, lineId, version, key))
          },
          ...(manages
            ? {
                onColumns: () => {
                  setOwnWin({ columns: null, busy: false, refused: null })
                  void readColumns()
                },
              }
            : {}),
        },
        pieces: {
          onMode: (mode) => setPiecesWin((now) => (now ? { ...now, mode, typed: true, failed: null } : now)),
          onTotal: (text) => setPiecesWin((now) => (now ? { ...now, total: text, typed: true, failed: null } : now)),
          onCells: (cells) => setPiecesWin((now) => (now ? { ...now, cells, typed: true } : now)),
          onSave: () => void savePieces(),
          onClose: () => setPiecesWin((now) => (now?.busy ? now : null)),
          people: {
            onAddPerson: (lineId) => openPerson(lineId),
            onChangePerson: (lineId, personId) => openPerson(lineId, personId),
            onRemovePerson: (lineId, personId) => {
              const id = recordRef.current?.request.id
              if (id) void write(`removePerson:${personId}`, (version, key) => port.removePerson(id, lineId, personId, version, key))
            },
            onFiles: (part, list, lineId) => void addFiles(part, list, lineId ?? null),
          },
        },
        options: {
          onPick: (topic, picked) => (optionsRow ? void writeChoices(optionsRow.id, optionsRow.choices.map((choice) => (choice.topic === topic ? { ...choice, picked } : choice))) : undefined),
          onRemove: (topic) => (optionsRow ? void writeChoices(optionsRow.id, optionsRow.choices.filter((choice) => choice.topic !== topic)) : undefined),
          onTopic: (text) => setOptionsWin((now) => (now ? { ...now, topic: text } : now)),
          onTyped: (text) => setOptionsWin((now) => (now ? { ...now, typed: text } : now)),
          onAdd: () => {
            const win = optionsWin
            if (!win || !optionsRow || optionHeld(optionsRow.choices, win.topic, win.typed)) return
            void writeChoices(optionsRow.id, [...optionsRow.choices, { topic: win.topic.trim(), options: choicesTyped(win.typed), picked: null }]).then((ok) => (ok ? setOptionsWin((now) => (now ? { ...now, topic: '', typed: '' } : now)) : undefined))
          },
          onClose: () => setOptionsWin(null),
        },
        person: {
          onField: (field, value) => setPerson((now) => (now ? { ...now, draft: { ...now.draft, [field]: value }, failed: null, typed: true } : now)),
          onSave: () => void savePerson(),
          onClose: () => setPerson((now) => (now?.busy ? now : null)),
        },
        // owb-of5 step 4 · Session 2 PR 2: the window opens on every typed cell saved (a tick later: the newest draft is drawn then).
        confirm: {
          ...confirmOrder.actions,
          onOpen: () =>
            void settled('confirm').then((go) => {
              if (go) setTimeout(() => confirmOrder.actions.onOpen?.(), 0)
            }),
          onOpenQuote: () =>
            void settled('confirm').then((go) => {
              if (go) setTimeout(() => confirmOrder.actions.onOpenQuote?.(), 0)
            }),
        },
        style: {
          onOpen: () => openStyle(),
          // The code follows the name until somebody types one.
          onDraft: (patch) => setStyleWin((now) => (now ? { ...now, draft: { ...now.draft, ...(patch.name !== undefined && now.draft.code === codeFromName(now.draft.name) ? { code: codeFromName(patch.name) } : {}), ...patch } } : now)),
          onSubmit: () => void sendStyle(),
          onScales: () => {
            if (companyId) readScales(companyId)
          },
          onClose: () => {
            if (styleWin?.busy) return
            setStyleWin(null)
            answerStyle(null)
          },
        },
      }}
    />
  )
  // owr-s2-fl2 row 9: the customer's own columns' window (the portal page's ONE window), over the page.
  const usedIds = (record?.request.ownColumns?.used ?? []).map((column) => column.id)
  return (
    <>
      {newcomer.window}
      {newProduct.window}
      {brought.window}
      {/* owr-s1-r5-3: "Decide for <customer>…" on the design's row reads the design and the band again once done (as the confirmed order's). */}
      <CustomerOverrideProvider
        onDone={() => {
          design.reread()
          if (record) readOffice(record.request.id)
        }}
      >
        {view}
      </CustomerOverrideProvider>
      <NotSavedWindow ask={linesDoor.ask} />
      {priceWindow}
      {priceOf !== null && record && office && companyId ? (
        <FirstPriceWindow
          companyId={companyId}
          styleId={priceOf}
          customer={{ id: office.request.party.id, name: office.request.party.name }}
          onClose={() => setPriceOf(null)}
          // The draft is read again as it is: what was typed on the page stays.
          onDone={() => void port.read(record.request.id).then(apply, () => undefined)}
        />
      ) : null}
      {refuse.window}
      <DesignLook api={api} open={design.look.open} fileId={design.look.fileId} others={design.look.others} saidNoAt={design.look.saidNoAt} customer={band?.party.name ?? office?.request.party.name ?? ''} order={title} busy={design.look.busy} problem={design.model?.problem ?? null} replaces={design.look.replaces} onSend={design.look.onSend} onClose={design.look.onClose} />
      <DoItAnywayWindow open={design.override.warnings !== null} onClose={design.override.onClose} warnings={design.override.warnings ?? []} act={{ words: flow('design.send'), run: design.override.onSend, busy: design.override.busy }} problem={design.model?.problem ?? null} />
      {ownWin && record ? (
        <OwnColumnsWindow
          model={{ open: true, door: 'office', columns: ownWin.columns, used: usedIds, values: record.request.ownColumns?.values ?? {}, busy: ownWin.busy, refused: ownWin.refused, writeHeld: held }}
          actions={{
            onClose: () => setOwnWin(null),
            onUse: (ids, dropValues) => void switchColumns(ids, dropValues),
            onCreate: (input) => {
              if (!ownPort) return
              setOwnWin((now) => (now ? { ...now, busy: true, refused: null } : now))
              ownPort
                .create(input, keyFor('ownCreate', input))
                .then(async (column) => {
                  await readColumns()
                  if (usedIds.length < 8) await switchColumns([...usedIds, column.id], false)
                  else setOwnWin((now) => (now ? { ...now, busy: false } : now))
                })
                .catch((error: unknown) => setOwnWin((now) => (now ? { ...now, busy: false, refused: refusalWords(error) } : now)))
            },
            onCloseColumn: (column) => {
              if (!ownPort) return
              ownPort
                .close(column.id, column.version, keyFor('ownClose', { id: column.id, version: column.version }))
                .then(() => readColumns())
                .catch((error: unknown) => setOwnWin((now) => (now ? { ...now, refused: refusalWords(error) } : now)))
            },
          }}
        />
      ) : null}
    </>
  )
}
