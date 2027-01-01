'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import type { ApiClient } from '../../../../../lib/api/client'
import { isApiError, issuePath } from '../../../../../lib/api/errors'
import { readOnceMore, spreadLater } from '../../../../../lib/api/read-once-more' // FR-10 (R2 #10): the baskets' one quiet 429 retry
import { overrideWarningsOf, type OverrideWarning } from '../../../../../lib/window-shell/override'
import { nextDesignOf, type DesignShown } from '../../../../_shared/design-look/next-design'
import { inItsPlace, onlyReplaces } from '../../../../_shared/design-look/replaces'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useLocale } from '../../../../../lib/i18n/provider'
import { orderPicturePath, orderPictureSaver, pictureReader } from '../../../../../lib/record-picture/api'
import { officeOrderPictureUpload } from '../../../../../lib/record-picture/upload-ports' // owr-s2-13 (step 3)
import { pictureKindOf, type PictureChoice } from '../../../../../lib/record-picture/order-picture'
import { orderFilesOf, type OrderFilesRead } from '../../../../../lib/record-thread/files-view/model'
import { basketsOf, readOrderBaskets, routeTilesOf } from '../../../../../lib/production/baskets-board'
import { readLineRoutes } from '../../../../products/styles/routing/line/api' // owr-s2-tiles: the order's routes (the Production tab's own read)
import { solveCall } from '../../../../production/baskets/api' // owr-a-f8b (row 30): the basket window's own "Problem solved" call
import { orderLogPath, orderLogReader } from '../../../../../lib/change-log/api'
import { askApproval, readRecordRequests } from '../../../../../record-panels/approvals/api' // owb-of7: the design's approval
import { isDesigner } from '../../../../../lib/session/designer' // the designer's wall
import { bringDesignWords, designQuestion, useFlowWords } from '../flow-words'
import { readProblem, companyToday } from '../../model' // FR-10 (R2 #10): + readProblem (a failed first baskets read, in words)
import { basketsFailureOf } from '../production/flow-now' // FR-10 (R2 #10)
import type { Order } from '../../api'
import { answerPaymentNotice, downloadOrderZip, giveToCustomersDesigner, readPaymentNotices, readWarehouseLegs, restrictOrder, type PaymentNotice } from './api'
import { designAnswersOf, designApprovedOf, designAskBodyOf, designAskOpen, designFilesOf, DESIGNS_IN_ONE, designStateOf, designWithHelpOf, flowProblemOf, maySendDesign, mayRestrict, readsDesignState, type DesignAnswer, type DesignState, type LegFacts, type OrderFlowActions, type OrderFlowModel } from './model'
import { peopleChanged } from '../../../../../lib/chat-panel/profile/bus' // gh-s1-reread (A11)
import { useOrderMembers } from './use-order-members' // owr-s2-41 step 3: the people on the order = the chat's members (S1's ONE read)
import { askRecipientOf } from '../revised-order-ask' // gh-s1-ask-links: the design ask goes to the confirmation's recipient
import { orderReadsOf } from '../order-reads' // nr-file-acts (D2): the baskets and the "I paid" notices only for who reads them

/**
 * owr-ov-a7 (BLOCKS A47): "Send the design for approval" while a design request waits. `warnings` (null: none) are the ONE
 * "Do it anyway…" window's (lib/window-shell DoItAnywayWindow), in the office's words; `onSend` sends the design again with the
 * person's reason (the waiting request is withdrawn in the same step); `onClose` closes it without sending.
 */
export interface DesignOverride {
  readonly warnings: readonly OverrideWarning[] | null
  readonly onSend: (override: OverrideInput) => void
  readonly onClose: () => void
}

/** The statuses whose orders may have a leg at our warehouse (S3's warehouse way): the legs are read only then. */
const LEG_STATUSES = new Set<string>(['SHIPPED', 'PARTLY_SHIPPED', 'CLOSED'])
/**
 * The statuses whose orders have baskets on the floor (S5's board). owr-a-f8a (W6; the lead's pick 5): a CONFIRMED order too — before the
 * print the board answers none ("No basket yet. Print and start the work…"), a printed order still Confirmed shows its baskets.
 */
const FLOOR_STATUSES = new Set<string>(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])

/** The files of the order that may be its picture: an image or a PDF everybody on the order may see (never body data). */
export function pictureChoicesOf(read: OrderFilesRead | null | undefined): PictureChoice[] {
  if (!read) return []
  return orderFilesOf(read)
    .filter((file) => !file.bodyData && (file.contentType.startsWith('image/') || file.contentType === 'application/pdf'))
    .map((file) => ({ fileId: file.id, name: file.name, kind: pictureKindOf({ type: file.contentType, name: file.name }), small: null }))
}

/**
 * owb-of5 — what the order band and the Overview read beside the order (the container's; the view draws OrderFlowModel only):
 * S3's warehouse legs (It arrived / Send on), the picture's ports (orders.manage changes it: sales and the owner, never the designer),
 * the request the order came from (its subject; "The order as it was written"), S5's baskets per department (the strip), and
 * Restrict on the floor (of1 step 4; the order is read again after it).
 */
export function useOrderFlow(input: { api: ApiClient; order: Order | null; permissions: readonly string[]; files: OrderFilesRead | null | undefined; onReload: () => void; /* gh-s1-walk2-order (E18) */ onFilesChanged?: () => void }): { model: OrderFlowModel | null; actions: OrderFlowActions; designOverride: DesignOverride; /** "Look and send…": the design before it goes (areas/_shared/design-look). */ designLook: { readonly open: boolean; readonly fileId: string | null; readonly others: readonly string[]; /** More pictures than one window takes: how many do not go along. */ readonly leftOut: number; readonly saidNoAt: string | null; /** An older one still waits: this one takes its place. */ readonly replaces: boolean; readonly onSend: () => void; readonly onClose: () => void }; /* owr-buildc-ns3b */ rereadDesign: () => void; /* owr-gh-s2-order-reads (F1, T5) */ rereadLegs: () => void; /* gh-s1-reread */ again: () => void; /* gh-s1-rest (S1-A14) */ rereadNotices: () => void } {
  const { api, order, permissions, files, onReload } = input
  // gh-s1-walk2-order (E18, S5's walk 2): a picture uploaded in "The picture of the order" is a new file of the order — the Files tab
  // read it only at the next page load ("Files 2" with 3 files). The page's files are read again once the upload is done.
  const filesChanged = useRef(input.onFilesChanged)
  filesChanged.current = input.onFilesChanged
  const locale = useLocale()
  const orderId = order?.id ?? null
  const status = order?.status ?? null
  const [legs, setLegs] = useState<LegFacts[] | null>(null)
  const [departments, setDepartments] = useState<OrderFlowModel['departments']>(null)
  const [baskets, setBaskets] = useState<OrderFlowModel['baskets']>(null) // owb-of6
  // FR-10 (fix round 2026-12-21, R2 #10): the baskets' FIRST read failed (a key of the `orders` words): Production now says so, with Try
  // again (onBaskets) — never a silent nothing where "No basket yet" stood. null: read, reading, or not asked.
  const [basketsProblem, setBasketsProblem] = useState<string | null>(null)
  // owr-ord-fin1 (P/office.js:173-179 the office basket window on the order page): who a basket may be given to (the board read's
  // `people`), and a re-read of the baskets after the window moved, gave or solved one.
  const [basketPeople, setBasketPeople] = useState<OrderFlowModel['basketPeople']>(null)
  const [basketsRead, setBasketsRead] = useState(0)
  // gh-s1-reread (glitch hunt 12-07, T2): the page's word "read them again" — after MY act, on Reload and on the resync (the poll): the
  // "I paid" notices, the design's state and the log follow the order (the legs and baskets have their own: rereadLegs, onBaskets).
  const [turn, setTurn] = useState(0)
  const again = useCallback(() => setTurn((count) => count + 1), [])
  const [notices, setNotices] = useState<PaymentNotice[] | null>(null) // owb-of6
  const [noticeAct, setNoticeAct] = useState<{ busy: string | null; problem: string | null }>({ busy: null, problem: null })
  const [zip, setZip] = useState<OrderFlowModel['zip']>({ busy: false, leftOut: null, problem: null })
  const [restrict, setRestrict] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null })
  const [design, setDesign] = useState<{ state: DesignState | null; approved: { name: string; at: string } | null; answers?: DesignAnswer[]; busy: boolean; problem: string | null; linkOnce?: string | null; /** the designer's wall: what this reader sends goes to the office; it has it now */ handedOver?: boolean; toOffice?: boolean; withOffice?: boolean }>({ state: null, approved: null, busy: false, problem: null }) // owb-of7; owr-s4-f9: + approved; gh-s1-ask-links: + linkOnce

  // S3's legs: only for a reader with shipping.view and an order that left (never asked for a draft or one in production).
  const seesShipping = permissions.includes('shipping.view')
  // nr-file-acts (D2): the baskets board (workorders.view) and the "I paid" notices (orders.view) only for who reads them — the
  // factory designer (orders.view.own) got a 403 on both.
  const reads = useMemo(() => orderReadsOf(permissions), [permissions])
  // owr-gh-s2-order-reads (glitch hunt F1): "It arrived" changes the leg, not the order's status — the page asks for the legs again
  // after a leg act, a shipment event and the poll (rereadLegs).
  // A failed re-read keeps the legs shown for this order (owr-b-40); a failed first read shows none, as before.
  const [legsRead, setLegsRead] = useState(0)
  const rereadLegs = useCallback(() => setLegsRead((count) => count + 1), [])
  const legsFor = useRef<string | null>(null)
  useEffect(() => {
    if (!orderId || !status || !seesShipping || !LEG_STATUSES.has(status)) {
      legsFor.current = null
      return setLegs(null)
    }
    const abort = new AbortController()
    readWarehouseLegs(api, orderId, abort.signal)
      .then((rows) => {
        legsFor.current = orderId
        setLegs(rows)
      })
      .catch(() => {
        if (legsFor.current !== orderId) setLegs(null)
      })
    return () => abort.abort()
  }, [api, orderId, status, seesShipping, legsRead])

  // S5's baskets per department (the strip): only while the order is on the floor.
  // owr-gh-s2-order-reads (glitch hunt T4): the board is also read again on a floor event, after the print and on the poll
  // (onBaskets); a failed re-read keeps the board shown for this order (owr-b-40).
  // FR-10 (fix round 2026-12-21, R2 #10): a 429 of a burst is asked ONCE more, quietly (lib/api/read-once-more.ts, at its own moment),
  // while this read is still wanted; a failed FIRST read is said (basketsProblem: "Couldn't load Baskets · Try again"), never nothing.
  const basketsFor = useRef<string | null>(null)
  useEffect(() => {
    if (!orderId || !status || !FLOOR_STATUSES.has(status) || !reads.baskets) {
      basketsFor.current = null
      setBasketsProblem(null)
      return setDepartments(null)
    }
    const abort = new AbortController()
    // owr-s2-tiles (BUILD-A's Production walk; P rec.js:438 deptStrip over orderStages): the board names the six and every route in use;
    // the order's line routes keep only ITS departments (no route read: every column, as before).
    readOnceMore(() => Promise.all([readOrderBaskets(api, orderId, abort.signal), readLineRoutes(api, orderId, abort.signal).catch(() => null)]), () => !abort.signal.aborted, spreadLater())
      .then(([board, routes]) => {
        // owr-s2-16 (look round 2 S2-14): every department of the order's routes, an empty one too.
        setDepartments(routeTilesOf(board, routes ? new Set(routes.lines.flatMap((line) => line.steps.map((step) => step.departmentId))) : null, locale))
        // owb-of6 (L8): the Baskets rows switch to S5's read once it answers. owr-a-f15 (W1): a basket at an outside step comes marked
        // `outside` (basketsOf, owr-a-f15b), so the band's chip never calls it ready.
        setBaskets(basketsOf(board, locale))
        setBasketPeople(board.people ?? null) // owr-ord-fin1
        setBasketsProblem(null) // FR-10 (R2 #10)
        basketsFor.current = orderId
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return // a newer read (or the page left) owns the part
        const failure = basketsFailureOf({ shownFor: basketsFor.current, orderId, problem: readProblem(error) }) // FR-10 (R2 #10)
        if (failure.keep) return // owr-gh-s2-order-reads: keep what is shown
        setDepartments(null)
        setBaskets(null)
        setBasketPeople(null)
        setBasketsProblem(failure.problem)
      })
    return () => abort.abort()
  }, [api, orderId, status, locale, basketsRead, reads.baskets])
  const onBaskets = useCallback(() => setBasketsRead((count) => count + 1), []) // owr-ord-fin1
  // owr-a-f8b (row 30; P rec.js:462 "Solved"; the lead's pick 3): Problems & holds answers a basket's floor problem — the basket window's own
  // call (POST /production/calls/:id/solve), only for who answers the floor's calls; then the baskets are read again.
  const maySolve = permissions.includes('production.calls.answer')
  const [solve, setSolve] = useState<{ busy: string | null; problem: string | null }>({ busy: null, problem: null })
  const onSolve = useCallback(
    (callId: string) => {
      if (!maySolve || solve.busy) return
      setSolve({ busy: callId, problem: null })
      solveCall(api, callId)
        .then(() => {
          setSolve({ busy: null, problem: null })
          onBaskets()
        })
        .catch((error: unknown) => {
          // gh-s1-words-2 (A13): our words, never the API's English; a moved basket reads the baskets again.
          const said = flowProblemOf(error, 'solve.failed')
          setSolve({ busy: null, problem: said.key })
          if (said.reread) onBaskets()
        })
    },
    [api, maySolve, solve.busy, onBaskets],
  )

  // ---- owb-of6 step 3: the customer's "I paid" notices (of1; before it lands the read fails and nothing is shown) ----
  // gh-s1-rest (glitch hunt S1-A14): read again on their own too — a customer's new "I paid" (the live payment_notice.sent) and every
  // resync (the poll), on any tab (Money's count, Overview's waiting row): they move without the order's version. A failed re-read
  // keeps the notices shown for this order (owr-b-40); a failed first read shows none, as before.
  const noticesFor = useRef<string | null>(null)
  const readNotices = useCallback(
    (id: string, signal?: AbortSignal): Promise<void> => {
      // nr-file-acts (D2): only for who reads them (orders.view); anyone else shows none (as before) without a 403 call.
      if (!reads.notices) return Promise.resolve()
      return readPaymentNotices(api, id, signal)
        .then((rows) => {
          if (signal?.aborted) return
          noticesFor.current = id
          setNotices(rows)
        })
        .catch(() => {
          if (!signal?.aborted && noticesFor.current !== id) setNotices(null)
        })
    },
    [api, reads.notices],
  )
  useEffect(() => {
    if (!orderId) {
      noticesFor.current = null
      return setNotices(null)
    }
    const abort = new AbortController()
    void readNotices(orderId, abort.signal)
    return () => abort.abort()
  }, [orderId, readNotices, turn])
  const rereadNotices = useCallback(() => {
    if (orderId) void readNotices(orderId)
  }, [orderId, readNotices])
  const onNotice = useCallback(
    (noticeId: string, state: 'RECORDED' | 'DISMISSED', words: string | null = null) => {
      const notice = notices?.find((row) => row.id === noticeId)
      if (!orderId || !notice || noticeAct.busy) return
      setNoticeAct({ busy: noticeId, problem: null })
      answerPaymentNotice(api, orderId, noticeId, { version: notice.version, state, ...(words ? { words } : {}) })
        .then(() => {
          setNoticeAct({ busy: null, problem: null })
          void readNotices(orderId)
        })
        .catch((error: unknown) => {
          // gh-s1-money-tab (glitch hunt 12-07, C6): our words, never the API's English; answered or changed meanwhile: read again.
          const changed = isApiError(error) && error.kind === 'conflict'
          const priced = isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'body/words') // owr-s3-asks: an amount in the words
          setNoticeAct({ busy: null, problem: changed ? 'notices.changed' : priced ? 'notices.priceWords' : 'notices.failed' })
          if (changed) void readNotices(orderId)
        })
    },
    [api, orderId, notices, noticeAct.busy, readNotices],
  )

  // ---- owb-of6 step 4: Download all — ONE zip (of1 step 5), saved as "<number> files.zip"; the left-out count said under it ----
  const number = order?.number ?? null
  const onZip = useCallback(() => {
    if (!orderId || zip.busy) return
    setZip({ busy: true, leftOut: null, problem: null })
    downloadOrderZip(api, orderId)
      .then(({ bytes, leftOut, missing }) => {
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }))
        const link = document.createElement('a')
        link.href = url
        link.download = `${number ?? 'order'} files.zip`
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
        setZip({ busy: false, leftOut, missing, problem: null })
      })
      .catch((error: unknown) => setZip({ busy: false, leftOut: null, problem: zipProblemOf(error) }))
  }, [api, orderId, number, zip.busy])
  const log = useMemo(() => (orderId ? orderLogReader(api, orderLogPath('office', 'order', orderId)) : null), [api, orderId])
  // ---- end owb-of6

  // ---- owb-of7 step 2: the design's approval — its state (the order's ARTWORK / PROOF requests, partners.approvals.view) and the send ----
  // owb-b8: the office designer on the order reads them too (readsDesignState: GET /approvals-out's order-scoped path).
  const seesApprovals = readsDesignState(permissions)
  // owr-s2-f3 (rows 3, 4): the order whose design requests answered — "no request yet" is a fact only once read (a failed read: none).
  const [designRead, setDesignRead] = useState<string | null>(null)
  // Two reads can cross (an act, then its Undo): an older one never takes the place of a newer one.
  const designTurn = useRef({ asked: 0, shown: 0 })
  const readDesign = useCallback(
    (id: string, signal?: AbortSignal) => {
      const mine = ++designTurn.current.asked
      return readRecordRequests(api, { type: 'SalesOrder', id }, signal)
        .then((answer) => {
          if (mine < designTurn.current.shown) return
          designTurn.current.shown = mine
          setDesign((now) => ({ ...now, state: designStateOf(answer.requests), approved: designApprovedOf(answer.requests), answers: designAnswersOf(answer.requests), handedOver: answer.handedOver !== undefined, ...(answer.toOffice !== undefined ? { toOffice: answer.toOffice } : {}) })) // owr-s4-f9: + who approved
          setDesignRead(id)
        })
        .catch(() => undefined)
    },
    [api],
  )
  useEffect(() => {
    if (!orderId || !seesApprovals) return
    const abort = new AbortController()
    void readDesign(orderId, abort.signal)
    return () => abort.abort()
  }, [orderId, seesApprovals, readDesign, turn])
  // owr-buildc-ns3b (the wave 1 look): the design's state read again on the page's word — after "Decide for <customer>" recorded the
  // customer's yes, the band and the agreement say "approved" at once (no stale "waits for the customer's approval").
  const rereadDesign = useCallback(() => {
    if (orderId && seesApprovals) void readDesign(orderId)
  }, [orderId, seesApprovals, readDesign])
  const mayDesign = maySendDesign(permissions)
  // Every design of the order goes in one ask: its picture first.
  const allDesigns = useMemo(() => designFilesOf(order), [order])
  const designs = useMemo(() => allDesigns.slice(0, DESIGNS_IN_ONE), [allDesigns])
  const pictureFileId = designs[0] ?? null
  const language = order?.language === 'en' ? 'en' : 'it'
  // owr-ov-a7 (BLOCKS A47, the override kit): a design request still waits — the API answers 409 override/REPLACES_WAITING; the
  // ONE "Do it anyway…" window (S2 mounts it from `designOverride`) sends it again with the reason, and the waiting one is
  // withdrawn in the same step. No design stays a stop (held 'design.noDesign').
  const office = useFlowWords()
  const [designWarnings, setDesignWarnings] = useState<readonly OverrideWarning[] | null>(null)
  // One way for a design to the customer: the look first, then "Send to <customer>". A designer's own press goes to the office (no look: it looks).
  const { toast } = useToast()
  const [looking, setLooking] = useState(false)
  const [replaces, setReplaces] = useState(false)
  // What the look shows and its send takes: the drawing a designer handed over, else the order's own designs.
  const own = useMemo<DesignShown | null>(() => (designs.length > 0 ? { fileIds: designs, language, leftOut: allDesigns.length - designs.length } : null), [designs, language, allDesigns])
  const [shown, setShown] = useState<DesignShown | null>(null)
  const designToOffice = design.toOffice ?? isDesigner(permissions)
  const sendDesignNow = useCallback((override?: OverrideInput, look = shown) => {
    if (!orderId || !look || design.busy || !mayDesign) return
    setDesign((now) => ({ ...now, busy: true, problem: null, linkOnce: null, withOffice: false }))
    // owr-s1-f12b: the ONE body (band/model designAskBodyOf), shared with the design desk. gh-s1-ask-links (E1): to the confirmation's
    // recipient when there is one (the revised order's rule), else the portal task only; a link the API answers is shown once.
    const recipient = order ? askRecipientOf(api, order, { quotes: permissions.includes('quotes.view') }) : Promise.resolve(null)
    bringDesignWords()
      .then(() => recipient)
      .then((to) => askApproval(api, { ...designAskBodyOf({ orderId, number, pictureFileId: look.fileIds[0]!, language: look.language, today: companyToday(), question: designQuestion, recipient: to, others: look.fileIds.slice(1) }), ...(override ? { override } : {}) }))
      .then((answer) => {
        setDesignWarnings(null)
        setLooking(false)
        toast(office(answer.request === null ? 'design.withOffice' : 'design.sent'), 'success')
        // The designer's wall: no request = the office has the design now, the customer nothing yet.
        setDesign((now) => (answer.request === null ? { ...now, busy: false, withOffice: true } : { ...now, busy: false, state: 'WAITS', linkOnce: answer.url }))
        void readDesign(orderId)
      })
      .catch((error: unknown) => {
        const warnings = overrideWarningsOf(error)
        if (!override && onlyReplaces(warnings)) {
          setReplaces(true) // the look says it, and its own act sends it in the old one's place
          return setDesign((now) => ({ ...now, busy: false }))
        }
        if (warnings && !override) {
          setLooking(false)
          setDesignWarnings(warnings.map((warning) => (warning.code === 'REPLACES_WAITING' ? { ...warning, words: office('design.replaces') } : warning)))
          return setDesign((now) => ({ ...now, busy: false }))
        }
        // gh-s1-words-2 (E8): by kind (the picture no longer a file of the order, the order moved on or ended), else design.failed.
        const said = flowProblemOf(error, 'design.failed')
        setDesign((now) => ({ ...now, busy: false, problem: said.key }))
        if (said.reread) onReload()
      })
  }, [api, order, permissions, orderId, shown, design.busy, mayDesign, number, readDesign, office, onReload, toast])
  const onSendDesign = useCallback(() => {
    if (designToOffice) return sendDesignNow(undefined, own)
    if (!orderId || !mayDesign || design.busy) return
    setDesign((now) => ({ ...now, busy: true, problem: null }))
    // Read at the press: what the designer handed over last is what is looked at. Not read: nothing is shown in its place.
    nextDesignOf(api, { type: 'SalesOrder', id: orderId }, own).then(
      ({ requests, handedOver, next }) => {
        setDesign((now) => ({ ...now, busy: false, handedOver, problem: next ? null : 'design.noDesign' }))
        if (!next) return
        setShown(next)
        setReplaces(designAskOpen(requests))
        setLooking(true)
      },
      (error: unknown) => setDesign((now) => ({ ...now, busy: false, problem: flowProblemOf(error, 'design.failed').key })),
    )
  }, [api, designToOffice, sendDesignNow, own, orderId, mayDesign, design.busy])
  const designOverride = useMemo<DesignOverride>(
    () => ({ warnings: designWarnings, onSend: (override: OverrideInput) => sendDesignNow(override), onClose: () => setDesignWarnings(null) }),
    [designWarnings, sendDesignNow],
  )
  const designLook = useMemo(() => ({ open: looking, fileId: shown?.fileIds[0] ?? null, others: shown?.fileIds.slice(1) ?? [], leftOut: shown?.leftOut ?? 0, saidNoAt: shown?.saidNoAt ?? null, replaces, onSend: () => sendDesignNow(replaces ? inItsPlace(office('design.replacedBy')) : undefined), onClose: () => setLooking(false) }), [looking, shown, sendDesignNow, replaces, office])
  // ---- end owb-of7

  // owr-s2-41 step 3 (lead 04's decision (a)): the Overview's People card reads the order chat's members — the band's faces' own read.
  const members = useOrderMembers(api, orderId)

  const manages = permissions.includes('orders.manage')
  const read = useMemo(() => pictureReader(api), [api])
  const save = useMemo(() => (orderId && manages ? orderPictureSaver(api, orderPicturePath('office', 'order', orderId)) : null), [api, orderId, manages])
  const choices = useMemo(() => pictureChoicesOf(files), [files])
  // owr-s2-13 (step 3; P/oplus.js coverModal): "Choose an image or a PDF…" — the order's own file (files.upload), shared with its customer
  // for who may share (files.manage), then used at once; only for who may change the picture (orders.manage).
  const companyId = order?.companyId ?? null
  const partyId = order?.partyId ?? null
  const uploads = permissions.includes('files.upload')
  const shares = permissions.includes('files.manage')
  const upload = useMemo(() => (orderId && save && uploads ? officeOrderPictureUpload(api, { orderId, companyId, partyId, share: shares, onDone: () => filesChanged.current?.() }) : null), [api, orderId, save, uploads, companyId, partyId, shares])

  const onRestrict = useCallback(
    (restricted: boolean) => {
      if (!order || restrict.busy) return
      setRestrict({ busy: true, problem: null })
      restrictOrder(api, order.id, { version: order.version, restricted })
        .then(() => {
          setRestrict({ busy: false, problem: null })
          onReload()
        })
        .catch((error: unknown) => {
          const said = flowProblemOf(error, 'restrict.failed') // gh-s1-words-2 (A13)
          setRestrict({ busy: false, problem: said.key })
          if (said.reread) onReload()
        })
    },
    [api, order, restrict.busy, onReload],
  )

  // owr-s2-f1 (finish row 3): Give the graphics to the designer — one press; the order is read again (withDesigner: the band says HELP).
  const [give, setGive] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null })
  const onGiveDesigner = useCallback(() => {
    if (!orderId || give.busy) return
    setGive({ busy: true, problem: null })
    giveToCustomersDesigner(api, { kind: 'ORDER', id: orderId })
      .then(() => {
        setGive({ busy: false, problem: null })
        onReload()
        peopleChanged({ recordType: 'SalesOrder', recordId: orderId }) // gh-s1-reread (A11): the designer shows on People at once
      })
      .catch((error: unknown) => {
        const said = flowProblemOf(error, 'give.failed') // gh-s1-words-2 (A13): "no factory designer yet" in the reader's words
        setGive({ busy: false, problem: said.key })
        if (said.reread) onReload()
      })
  }, [api, orderId, give.busy, onReload])

  if (!order) return { model: null, actions: {}, designOverride, designLook, rereadDesign, rereadLegs, again, rereadNotices }
  return {
    model: {
      legs,
      picture: { read, save, fileId: order.pictureFileId ?? null, choices, upload },
      restrict: { may: mayRestrict(permissions), now: order.restricted ?? null, busy: restrict.busy, problem: restrict.problem },
      subject: order.chain.portalOrder?.subject ?? null, // the name the customer gave the request it came from
      departments,
      baskets,
      basketsProblem, // FR-10 (R2 #10): a failed first read, said
      basketsAsked: !!status && FLOOR_STATUSES.has(status) && reads.baskets,
      basketPeople, // owr-ord-fin1
      solve: { may: maySolve, busy: solve.busy, problem: solve.problem }, // owr-a-f8b (row 30)
      log,
      logAgain: `${order.version}:${turn}`, // gh-s1-reread (B4)
      notices: { rows: notices, busy: noticeAct.busy, problem: noticeAct.problem, may: permissions.includes('payments.record') },
      zip,
      // owr-s2-f1 (finish row 2): no approval yet and the customer's designer on it = HELP, "The designer helps".
      design: { state: designWithHelpOf(design.state, order?.withDesigner), approved: design.approved /* owr-s4-f9 (row 31) */, answers: design.answers ?? [], may: mayDesign, held: !pictureFileId && !(design.handedOver && !designToOffice) ? 'design.noDesign' : null /* owr-ov-a7 (A47): a waiting request is no hold — the API warns (REPLACES_WAITING) */, busy: design.busy, problem: design.problem, toOffice: designToOffice, withOffice: design.withOffice ?? false, reads: seesApprovals && designRead === order.id /* owr-s2-f3 (rows 3, 4) */, linkOnce: design.linkOnce ?? null /* gh-s1-ask-links */ },
      members, // owr-s2-41 step 3
      give, // owr-s2-f1
    },
    actions: { onPictureSaved: onReload, onRestrict, onNotice, onZip, onSendDesign, onGiveDesigner, onBaskets /* owr-ord-fin1 */, onSolve /* owr-a-f8b */ },
    designOverride, // owr-ov-a7 (A47)
    designLook,
    rereadDesign, // owr-buildc-ns3b
    rereadLegs, // owr-gh-s2-order-reads (F1, T5)
    again, // gh-s1-reread
    rereadNotices, // gh-s1-rest (S1-A14)
  }
}

/** gh-s1-money-tab (glitch hunt 12-07, C6): a zip refusal in the reader's words (zip/EMPTY, zip/TOO_BIG), never the API's English. */
export function zipProblemOf(error: unknown): string {
  const paths = isApiError(error) ? error.issues.map(issuePath) : []
  if (paths.includes('zip/EMPTY')) return 'zip.empty'
  if (paths.includes('zip/TOO_BIG')) return 'zip.tooBig'
  return 'zip.failed'
}
