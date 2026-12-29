'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { downloadLink } from '../../../../record-panels/api'
import { storeUrl } from '../../../../record-panels/store'
import type { OfficeSession } from '../../../../lib/session/session'
import { useStateOf } from '../../../../lib/use-state-of'
import { noPricesFor, readersOf, type NoPrices, type NoPricesPerson, type Reader } from '../../../../lib/no-prices/model'
import { useNoPrices } from '../../../../lib/no-prices/use-no-prices'
import { getParty, getQuote } from '../../quotes/api'
import type { Order } from '../api'
import type { RecordTab } from '../model'
import {
  askApproval,
  getApproval,
  getChanges,
  getConfirmation,
  getFreeze,
  getMaterials,
  getOrderDepth,
  getTechPack,
  listSeasons,
  makeConfirmation,
  planMaterials,
  putBack,
  sendConfirmation,
  setOrderSeason,
  setPriority,
  withdrawApproval,
  type Approval,
  type Changes,
  type Confirmation,
  type Freeze,
  type Materials,
  type OrderDepth,
  type PriorityLevel,
  type Season,
  type TechPack,
} from './api'
import { outsideRefusalOf } from '../../../_shared/document-send/model'
import { confirmationRecipient, confirmationSendBody, type ConfirmationContact, depthCanOf, priorityBody, readProblemOf, writeProblemOf, type DepthCan } from './model'
import type { Phrase } from '../model'
// ---- F-OC-201 / 203 (L5, L9): the confirmation in the order's language; "Ask {customer}…" on a revision never asked ----
import { bringCustomerWords, customerLocaleOf, customerQuestionOf } from '../record/lines-draft'
import { askRecipientOf, askRevisedOrder, type AskReach } from '../record/revised-order-ask'
// ---- end F-OC-201 / 203

/** One part the depth reads: null value while it loads; a problem when the read failed (never drawn as empty). */
export interface DepthPart<T> {
  value: T | null
  problem: string | null
}

export type DepthDialog =
  | { kind: 'priority'; level: PriorityLevel; reason: string }
  | { kind: 'season'; seasonId: string }
  | { kind: 'ask'; note: string }
  | { kind: 'withdraw' }
  | { kind: 'send'; cc: string; subject: string; message: string }
  | { kind: 'putBack'; changeId: string; reason: string }
  | { kind: 'plan' }
  /** F-OC-203 (L5): "Ask {customer}…" — the customer re-confirms this revision (its ask was never sent, or expired). */
  | { kind: 'askRevision'; amendmentId: string; revision: number }

export interface SendState {
  recipient: { name: string; email: string } | null | undefined
  pdf: string | null
  result: { to: string; at: string } | null
  /** TH-0 follow-up (B-TH-004): the API named an address of another customer — its lines and the person's tick. */
  outside?: { lines: string[]; checked: boolean } | null
  /** The customer's people, read when the window opens, the quote's contact, and who was chosen by hand. */
  people?: { readonly contacts: readonly ConfirmationContact[]; readonly quoteContactId: string | null } | null
  chosenId?: string | null
  /** Somebody it would go to sees no prices: who else can have it. */
  noPrices?: { readonly person: NoPricesPerson; readonly answer: NoPrices; readonly others: readonly Reader[] | undefined } | null
}

/** F-OC-203 (L5): who the ask goes to (read when the window opens; null: no e-mail on file — the portal only) and where it went. */
export interface AskRevisionState {
  recipient: { name: string; email: string } | null | undefined
  reach: AskReach | null
}

export interface OrderDepthModel {
  can: DepthCan
  depth: DepthPart<OrderDepth>
  /** Only while the order waits for a yes (PENDING_APPROVAL). */
  approval: DepthPart<Approval> | null
  freeze: DepthPart<Freeze> | null
  changes: DepthPart<Changes> | null
  materials: DepthPart<Materials> | null
  confirmation: DepthPart<Confirmation> | null
  /** The newest confirmation's PDF (an address the browser reads), on the Documents tab. */
  confirmationPdf: DepthPart<string> | null
  /** null without sales.inquiries.view. */
  techPack: DepthPart<TechPack> | null
  // F-SA-234b: the finish forecast per line comes with the order's own production read (`dates.forecast`), not from here.
  seasons: Season[] | null
  dialog: DepthDialog | null
  busy: boolean
  problem: Phrase | null
  notice: { tone: 'success' | 'warning' | 'danger' | 'info'; words: Phrase } | null
  send: SendState | null
  /** F-OC-203: the "Ask {customer}…" window's state; absent: not open. */
  askRevision?: AskRevisionState | null
  /** owr-ov-a5 (BLOCKS A29): another person's request — the override kit's "Do it anyway…" window with its warnings; absent: closed. */
  withdrawAnyway?: { readonly warnings: readonly OverrideWarning[] } | null
}

export interface OrderDepthActions {
  onDialog?: (dialog: DepthDialog | null) => void
  onPriority?: () => void
  /** owr-a-f8a (row 28): set the priority in ONE press, no window — only a level that needs no reason (Rush off: back to Normal). */
  onPriorityLevel?: (level: Exclude<PriorityLevel, 'URGENT'>) => void
  onSeason?: () => void
  onAsk?: () => void
  onWithdraw?: () => void
  /** owr-ov-a5 (BLOCKS A29): take another person's request back with the reason; close the window. */
  onWithdrawAnyway?: (override: OverrideInput) => void
  onCloseWithdrawAnyway?: () => void
  onMakeConfirmation?: () => void
  onSend?: () => void
  /** The confirmation goes to this person of the customer. */
  onSendTo?: (contactId: string) => void
  /** TH-0 follow-up (B-TH-004): the "Send outside this customer" tick. */
  onSendOutside?: (checked: boolean) => void
  onPlan?: () => void
  onPutBack?: () => void
  /** F-OC-203 (L5): send the revision's ask (the ONE helper, revised-order-ask.ts). */
  onAskRevision?: () => void
  onRetry?: (part: 'depth' | 'approval' | 'freeze' | 'changes' | 'materials' | 'confirmation' | 'techPack') => void
  onDismissNotice?: () => void
}

const LOADING = { value: null, problem: null } as const

/** Reads one part whenever its key changes (null: not read here); `again` reads it once more. */
function usePart<T>(key: string | null, read: (signal: AbortSignal) => Promise<T>): [DepthPart<T> | null, () => void, (value: T) => void] {
  const [part, setPart] = useState<DepthPart<T> | null>(key ? LOADING : null)
  const [tick, setTick] = useState(0)
  const readRef = useRef(read)
  readRef.current = read
  useEffect(() => {
    if (!key) {
      setPart(null)
      return
    }
    const abort = new AbortController()
    setPart((known) => (known?.value != null && tick === 0 ? known : LOADING))
    readRef
      .current(abort.signal)
      .then((value) => !abort.signal.aborted && setPart({ value, problem: null }))
      .catch((error: unknown) => !abort.signal.aborted && setPart({ value: null, problem: readProblemOf(error) }))
    return () => abort.abort()
  }, [key, tick])
  const again = useCallback(() => setTick((value) => value + 1), [])
  const put = useCallback((value: T) => setPart({ value, problem: null }), [])
  return [part, again, put]
}

/**
 * The order studio's depth (B-W2b-323): reads what each tab shows — the band's priority, season and the yes it waits for on
 * every tab; what is frozen on Lines and Changes; the customer's materials on Lines; the changes on Changes; the confirmation,
 * its PDF and the tech pack on Documents (the milestones and the finish forecast come with the production read) — again whenever the order's version
 * moves (every write moves it), and does the writes, one at a time, each with the order's version as read and one
 * Idempotency-Key per dialog. A write that answers the order hands it to the studio (`onOrder`).
 */
export function useOrderDepth(input: { api: ApiClient; session: OfficeSession; order: Order | null; tab: RecordTab; onOrder: (order: Order) => void; onReload: () => void; onAmendDone: () => void }): { model: OrderDepthModel; actions: OrderDepthActions } {
  const { api, session, order, tab } = input
  const can = useMemo(() => depthCanOf(session.permissions), [session.permissions])
  const id = order?.id ?? null
  const at = order ? `${order.id}:${order.version}` : null
  const on = (...tabs: RecordTab[]) => (at && tabs.includes(tab) ? at : null)

  const [depth, againDepth] = usePart(at && can.view ? at : null, (signal) => getOrderDepth(api, id!, signal))
  const [approval, againApproval] = usePart(at && order?.status === 'PENDING_APPROVAL' ? at : null, (signal) => getApproval(api, id!, signal))
  const [freeze, againFreeze] = usePart(on('lines', 'changes'), (signal) => getFreeze(api, id!, signal))
  const [changes, againChanges] = usePart(on('changes'), (signal) => getChanges(api, id!, signal))
  // F-SA-235: the customer's materials are on Production › Materials (they moved from Lines).
  const [materials, againMaterials, putMaterials] = usePart(on('production'), (signal) => getMaterials(api, id!, signal))
  // ---- B-TH-214 (tabs 9 → 5): the confirmation is on Confirmation & changes; the tech pack and the dates on Production & dates ----
  const [confirmation, againConfirmation, putConfirmation] = usePart(at && tab === 'changes' ? at : null, (signal) => getConfirmation(api, id!, signal))
  // F-SA-230: the tech pack is read once per order version (the band's "Made from INQ-…" and Production's What we make it to both draw
  // it); F-PT-402 (B39): again on the order's version and on a file event of the inquiry while Production shows (the container).
  const [techPack, againTechPack] = usePart(can.inquiries && at ? at : null, (signal) => getTechPack(api, id!, signal))
  // F-SA-234: the milestones come with the order's own production read (orders.view, P16), no longer the planner's read here.
  // F-SA-234b: and the finish forecast per line too (`dates.forecast`): no read of every site's promise lines from the order page.

  // The newest confirmation's PDF (Confirmation & changes, B-TH-214): a presigned address the browser reads (60 s).
  const newestFile = confirmation?.value?.versions[0]?.fileId ?? null
  const [confirmationPdf, againPdf] = usePart(tab === 'changes' && newestFile && can.files ? newestFile : null, async () => storeUrl((await downloadLink(api, newestFile!)).download.url))

  // A window belongs to the order it was opened on: another order (a reload to a new id) starts with none, while it is drawn.
  const [dialog, setDialog] = useStateOf<DepthDialog | null>([id], null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Phrase | null>(null)
  const [withdrawAnyway, setWithdrawAnyway] = useState<{ readonly warnings: readonly OverrideWarning[] } | null>(null) // owr-ov-a5 (A29)
  const [notice, setNotice] = useState<OrderDepthModel['notice']>(null)
  const [seasons, setSeasons] = useState<Season[] | null>(null)
  const [send, setSend] = useStateOf<SendState | null>([id], null)
  const keyRef = useRef<string | null>(null)
  const orderRef = useRef(order)
  orderRef.current = order
  const dialogRef = useRef(dialog)
  dialogRef.current = dialog

  const open = useCallback((next: DepthDialog | null) => {
    setProblem(null)
    keyRef.current = next ? newIdempotencyKey() : null
    setDialog(next)
    if (!next || next.kind !== 'send') setSend(null)
  }, [id])

  // The season picker reads the company's open seasons when it opens.
  useEffect(() => {
    if (dialog?.kind !== 'season' || !order) return
    const abort = new AbortController()
    setSeasons(null)
    listSeasons(api, order.companyId, abort.signal)
      .then(setSeasons)
      .catch(() => !abort.signal.aborted && setSeasons([]))
    return () => abort.abort()
  }, [dialog?.kind, api, order])

  // The send dialog: who it goes to (the quote's contact, else the orders contact) and the PDF it carries.
  const sendOpen = dialog?.kind === 'send'
  useEffect(() => {
    if (!sendOpen || !order) return
    let gone = false
    setSend({ recipient: undefined, pdf: confirmationPdf?.value ?? null, result: null })
    const quoteId = order.chain.quote?.id ?? null
    Promise.all([getParty(api, order.partyId), quoteId && session.permissions.includes('quotes.view') ? getQuote(api, quoteId).then((quote) => quote.contactId).catch(() => null) : Promise.resolve(null)])
      .then(([party, contactId]) => !gone && setSend((known) => (known ? { ...known, people: { contacts: party.contacts, quoteContactId: contactId } } : known)))
      .catch(() => !gone && setSend((known) => (known ? { ...known, recipient: null } : known)))
    return () => {
      gone = true
    }
    // The order's id is what the recipient depends on.
  }, [sendOpen, id])

  // The paper shows prices: it goes to the first person who sees them; when nobody does, or a typed copy does not, the window says who.
  const noPrices = useNoPrices(sendOpen ? order?.partyId : null, order?.companyId)
  const sending: SendState | null = !send?.people
    ? send
    : (() => {
        const readers = readersOf(send.people.contacts, noPrices)
        const may = send.people.contacts.filter((contact) => readers.some((reader) => reader.id === contact.id))
        const recipient = readers.find((reader) => reader.id === send.chosenId) ?? confirmationRecipient(may, send.people.quoteContactId)
        const copies = dialog?.kind === 'send' ? dialog.cc.split(/[;,\s]+/) : []
        const person = noPricesFor(noPrices, { emails: copies }) ?? (recipient ? null : (noPrices?.people[0] ?? null))
        return { ...send, recipient, noPrices: person && noPrices ? { person, answer: noPrices, others: recipient ? undefined : readers } : null }
      })()

  // ---- F-OC-203 (L5): "Ask {customer}…" — who it goes to, read when the window opens (the confirmation's own rule) ----
  const [askRevision, setAskRevision] = useStateOf<AskRevisionState | null>([id], null)
  const readsQuotes = session.permissions.includes('quotes.view')
  const askingRevision = dialog?.kind === 'askRevision' ? dialog.amendmentId : null
  useEffect(() => {
    if (!askingRevision || !order) return
    let gone = false
    setAskRevision({ recipient: undefined, reach: null })
    void askRecipientOf(api, order, { quotes: readsQuotes, prices: true }).then((recipient) => !gone && setAskRevision((known) => (known ? { ...known, recipient } : known)))
    return () => {
      gone = true
    }
    // The revision asked about and the order are what the recipient depends on.
  }, [askingRevision, id])
  // ---- end F-OC-203

  /** One write at a time; a refusal is said in the dialog (or as a notice when none is open). */
  const write = useCallback(
    async (run: (key: string) => Promise<void>, success: Phrase | null, keep = false) => {
      if (busy) return
      setBusy(true)
      setProblem(null)
      setNotice(null)
      try {
        await run(keyRef.current ?? newIdempotencyKey())
        if (!keep) {
          setDialog(null)
          keyRef.current = null
        }
        if (success) setNotice({ tone: 'success', words: success })
      } catch (error) {
        const words = writeProblemOf(error)
        if (dialogRef.current) setProblem(words)
        else setNotice({ tone: 'danger', words })
        if (words.reload) input.onReload()
      } finally {
        setBusy(false)
      }
    },
    [busy, id, input],
  )

  const version = () => orderRef.current?.version ?? 1

  const actions: OrderDepthActions = {
    onDialog: (next) => open(next),
    onDismissNotice: () => setNotice(null),
    onRetry: (part) => ({ depth: againDepth, approval: againApproval, freeze: againFreeze, changes: againChanges, materials: againMaterials, confirmation: againConfirmation, techPack: againTechPack })[part](),
    onPriority: () => {
      const now = dialogRef.current
      if (now?.kind !== 'priority' || !order) return
      void write(async (key) => {
        await setPriority(api, order.id, { version: version(), ...priorityBody(now.level, now.reason) }, key)
        input.onReload()
      }, { key: 'notice.priority', params: { level: now.level } })
    },
    // owr-a-f8a (row 28; prototype rec.js:424 prodRush, one press): Production now's Rush, pressed while on — the same write as the
    // window's, with no reason (the domain asks one only for URGENT).
    onPriorityLevel: (level) => {
      if (!order) return
      void write(async (key) => {
        await setPriority(api, order.id, { version: version(), ...priorityBody(level, '') }, key)
        input.onReload()
      }, { key: 'notice.priority', params: { level } })
    },
    onSeason: () => {
      const now = dialogRef.current
      if (now?.kind !== 'season' || !order) return
      void write(async (key) => {
        await setOrderSeason(api, order.id, { version: version(), seasonId: now.seasonId || null }, key)
        input.onReload()
      }, { key: now.seasonId ? 'notice.season' : 'notice.seasonCleared' })
    },
    onAsk: () => {
      const now = dialogRef.current
      if (now?.kind !== 'ask' || !order) return
      void write(async (key) => {
        const answer = await askApproval(api, order.id, now.note.trim() || null, key)
        againApproval()
        // owr-ov-a5 (BLOCKS A28): no rule asks a yes any more — the order went on (read again), or still waits for what holds it.
        if (answer.confirmed) {
          input.onReload()
          setNotice({ tone: 'success', words: { key: 'notice.noRuleConfirmed' } })
        } else if (answer.waitsFor) setNotice({ tone: 'info', words: { key: answer.waitsFor === 'CREDIT' ? 'notice.noRuleCredit' : 'notice.noRuleMeasures' } })
        else setNotice({ tone: 'success', words: { key: 'notice.asked' } })
      }, null)
    },
    onWithdraw: () => {
      if (!order) return
      void write(async (key) => {
        // owr-ov-a5 (BLOCKS A29): another person's request — the kit's 409 opens "Do it anyway…" (the dialog closes; a new key then).
        const done = await withdrawApproval(api, order.id, key).then(
          () => true,
          (error: unknown) => {
            const warnings = overrideWarningsOf(error)
            if (!warnings) throw error
            setWithdrawAnyway({ warnings })
            return false
          },
        )
        if (!done) return
        againApproval()
        setNotice({ tone: 'success', words: { key: 'notice.withdrawn' } })
      }, null)
    },
    onWithdrawAnyway: (override) => {
      if (!order) return
      void write(async (key) => {
        await withdrawApproval(api, order.id, key, override)
        setWithdrawAnyway(null)
        againApproval()
      }, { key: 'notice.withdrawn' })
    },
    onCloseWithdrawAnyway: () => setWithdrawAnyway(null),
    onMakeConfirmation: () => {
      if (!order) return
      void write(async (key) => {
        const answer = await makeConfirmation(api, order.id, customerLocaleOf(order) /* F-OC-203 (L9): the order's language */, key)
        putConfirmation(answer.confirmation)
        if (!answer.made) setNotice({ tone: 'info', words: { key: 'notice.confirmationSame', params: { version: answer.version } } })
        againDepth()
      }, null)
    },
    onSend: () => {
      const now = dialogRef.current
      const recipient = sending?.recipient
      if (now?.kind !== 'send' || !order || !recipient) return
      void write(
        async (key) => {
          // TH-0 follow-up (B-TH-004): an address of another customer is refused until the person ticks "Send outside this customer".
          const body = confirmationSendBody({ to: recipient.email, cc: now.cc, subject: now.subject, message: now.message, language: customerLocaleOf(order) /* F-OC-203 (L9) */, outsideTicked: send?.outside?.checked === true })
          const answer = await sendConfirmation(api, order.id, body, key).catch((error: unknown) => {
            const outside = outsideRefusalOf(error)
            if (!outside || outside.hidden) throw error
            keyRef.current = null
            setSend((known) => (known ? { ...known, outside: { lines: outside.lines, checked: false } } : known))
            return null
          })
          if (!answer) return
          putConfirmation(answer.confirmation)
          setSend((known) => (known ? { ...known, result: { to: recipient.email, at: answer.confirmation.sentAt ?? new Date().toISOString() } } : known))
          againDepth()
        },
        null,
        true,
      )
    },
    onSendTo: (contactId) => setSend((known) => (known ? { ...known, chosenId: contactId } : known)),
    onSendOutside: (checked) => setSend((known) => (known?.outside ? { ...known, outside: { ...known.outside, checked } } : known)),
    onPlan: () => {
      if (!order) return
      void write(async (key) => {
        const answer = await planMaterials(api, order.id, key)
        putMaterials(answer)
        setNotice({ tone: 'success', words: { key: 'notice.planned', params: { made: answer.planned.made, changed: answer.planned.changed, removed: answer.planned.removed } } })
      }, null)
    },
    onPutBack: () => {
      const now = dialogRef.current
      if (now?.kind !== 'putBack' || !order) return
      void write(async (key) => {
        const answer = await putBack(api, order.id, now.changeId, { version: version(), ...(now.reason.trim() ? { reason: now.reason.trim() } : {}) }, key)
        input.onOrder(answer.order)
        if (answer.depositCancelled) setNotice({ tone: 'success', words: { key: 'notice.putBackDeposit', params: { revision: answer.change.revision } } })
      }, { key: 'notice.putBack' })
    },
    // F-OC-203 (L5): the customer re-confirms the revision — asked on it, to the recipient read when the window opened; the window
    // stays open with where it went, and the changes are read again (Waiting on {customer} lists the ask).
    onAskRevision: () => {
      const now = dialogRef.current
      if (now?.kind !== 'askRevision' || !order) return
      const recipient = askRevision?.recipient
      void write(
        async () => {
          await bringCustomerWords(order)
          const reach = await askRevisedOrder(api, order, now.amendmentId, customerQuestionOf(order, ''), { quotes: readsQuotes }, recipient)
          setAskRevision((known) => ({ recipient: known?.recipient, reach }))
          againChanges()
        },
        null,
        true,
      )
    },
    // F-PT-402 (B-PT-013): the tech pack's files open through the order's own open route (the ONE viewer), never a bare download.
  }

  return {
    model: {
      can,
      depth: depth ?? LOADING,
      approval,
      freeze,
      changes,
      materials,
      confirmation,
      confirmationPdf,
      techPack,
      seasons,
      dialog,
      busy,
      problem,
      notice,
      send: sending ? { ...sending, pdf: sending.pdf ?? confirmationPdf?.value ?? null } : null,
      askRevision: dialog?.kind === 'askRevision' ? askRevision : null, // F-OC-203
      withdrawAnyway, // owr-ov-a5 (A29)
    },
    actions: { ...actions, onRetry: (part) => (part === 'confirmation' ? (againConfirmation(), againPdf()) : actions.onRetry?.(part)) },
  }
}
