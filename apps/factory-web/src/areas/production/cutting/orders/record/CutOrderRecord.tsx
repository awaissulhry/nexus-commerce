'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { isApiError } from '../../../../../lib/api/errors'
import { useT } from '../../../../../lib/i18n/provider'
import { overrideWarningsOf, type OverrideWarning } from '../../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { useCoalesced, useLive } from '../../../_shared/hooks'
import { olderRead } from '../../../../../lib/records/older-read' // fx-11: a read older than the record held is dropped
import { loading, phrase, readProblem, type Part } from '../../model'
import {
  allocateRolls,
  cancelCutOrder,
  cancelLay,
  getCutOrder,
  getReconciliation,
  labelPrinters,
  newTicket,
  printTicket,
  reconcileCutOrder,
  releaseCutOrder,
  removeLayRoll,
  rollCandidates,
  unreleaseCutOrder,
  voidTicket,
  type CutOrderRecord as Record_,
  type PrintAnswer,
  type Printer,
  type Reconciliation,
  type RollCandidates,
} from '../api'
import { allocationWarningsOf, NO_RECONCILE, offeredCandidates, orderProblem, ordersCanOf, orderTabOf, ORDERS_NAMESPACE, reconcileBody, type ReconcileDraft } from '../model'
import { CutOrderRecordView, type CutOrderRecordModel, type OrderDialog } from './view/CutOrderRecordView'
import { changeLayPlies } from '../api' // owr-s5-gh-plies (S5-05)
import { pageTimeZone } from '../../../../../lib/i18n/clock'
import { WithMessages } from '../../../../../record-panels/i18n'

const LIVE_TYPES = /^(cut_order|cut_ticket|ply_run|lay|cut_consumption)\./

/**
 * `/w/<company>/production/cutting/orders/<id>` (SCR-238-order; `?tab=lay|pieces|yield|tickets`): the cut order and its
 * reconciliation (ordered, cut and recut; the fabric per lay), each read on its own (a part that fails says so with Try again),
 * live cut order, ticket, lay and fabric-used events of this cut order, and the writes — Release, Back to planning, Cancel,
 * Allocate rolls and Remove, Print (or show) and Void tickets, Reconcile cut — each one command with its Idempotency-Key (kept for
 * a retry of the same write), at the version the screen read; a refusal in our words.
 * owr-ov-c5c6-web (design/finish-audit-2026-12-03 BLOCKS C61, C62; the override kit): Allocate refused with warnings only (409, every
 * issue `override/<CODE>`: a quality concession on a roll, a lay of two shrinkage groups) opens the ONE "Do it anyway…" window over the
 * rolls dialog; its act is Allocate's own and sends the same rolls again with the reason. A hard stop stays the dialog's refusal.
 */
export function CutOrderRecord(props: { cutOrderId: string }) {
  return (
    <WithMessages namespaces={[ORDERS_NAMESPACE]}>
      <CutOrderRecordContainer {...props} />
    </WithMessages>
  )
}

function CutOrderRecordContainer({ cutOrderId }: { cutOrderId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/production\/cutting\/orders\/[^/]+\/?$/, '')
  const can = useMemo(() => ordersCanOf(session.permissions), [session.permissions])
  const tab = orderTabOf(params?.get('tab'))

  const [record, setRecord] = useState<CutOrderRecordModel['record']>({ status: 'loading', value: null, problem: null })
  const [recon, setRecon] = useState<Part<Reconciliation>>(loading())
  const [candidates, setCandidates] = useState<Part<RollCandidates>>(loading())
  const [printers, setPrinters] = useState<Part<readonly Printer[]>>(loading())
  const [dialog, setDialog] = useState<OrderDialog | null>(null)
  const [reconcile, setReconcile] = useState<ReconcileDraft>(NO_RECONCILE)
  const [shown, setShown] = useState<PrintAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<CutOrderRecordModel['problem']>(null)
  const [notice, setNotice] = useState<CutOrderRecordModel['notice']>(null)
  const writeKey = useRef<string | null>(null)
  const t = useT(ORDERS_NAMESPACE)
  // owr-ov-c5c6-web (C61, C62): the act the "Do it anyway…" window holds (its words, its send with the reason) and its send under way.
  const [anyway, setAnyway] = useState<{ readonly warnings: readonly OverrideWarning[]; readonly words: string; readonly send: (override: OverrideInput) => Promise<unknown> } | null>(null)
  const [anywayBusy, setAnywayBusy] = useState(false)

  const readRecon = useCallback(() => {
    getReconciliation(api, cutOrderId)
      .then((value) => setRecon({ value, problem: null }))
      .catch((error: unknown) => setRecon({ value: null, problem: readProblem(error) }))
  }, [api, cutOrderId])

  const load = useCallback(async () => {
    if (!can.view) return
    try {
      const value = await getCutOrder(api, cutOrderId)
      // fx-11 (end check): a live re-read that left before a write and answered after the write's own read never puts the cut
      // order as it was back (olderRead): the next write would send that version and be refused as changed (409).
      setRecord((held) => (held.value && olderRead(held.value.cutOrder, value.cutOrder) ? held : { status: 'ready', value, problem: null }))
      readRecon()
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setRecord({ status: 'missing', value: null, problem: null })
      else if (isApiError(error) && (error.kind === 'forbidden' || error.kind === 'step_up')) setRecord({ status: 'forbidden', value: null, problem: null })
      else setRecord({ status: 'error', value: null, problem: readProblem(error) })
    }
  }, [api, cutOrderId, can.view, readRecon])

  useEffect(() => {
    void load()
  }, [load])

  const reread = useCoalesced(() => void load(), 800)
  // owr-b-6c (W12): the band says no Live any more; the stream still reads the cut order again on its changes and on a reconnect.
  useLive(
    (change) => {
      if (LIVE_TYPES.test(change.type) && change.fields.cutOrderId === cutOrderId) reread()
    },
    () => void load(),
    can.view,
  )

  const readCandidates = useCallback(() => {
    setCandidates(loading())
    rollCandidates(api, cutOrderId)
      .then((value) => setCandidates({ value, problem: null }))
      .catch((error: unknown) => setCandidates({ value: null, problem: readProblem(error) }))
  }, [api, cutOrderId])

  const readPrinters = useCallback(() => {
    const siteId = record.value?.cutOrder.siteId
    if (!siteId) return
    if (!can.print) {
      setPrinters({ value: [], problem: null })
      return
    }
    setPrinters(loading())
    labelPrinters(api, siteId)
      .then((value) => setPrinters({ value, problem: null }))
      .catch((error: unknown) => setPrinters({ value: null, problem: readProblem(error) }))
  }, [api, record.value?.cutOrder.siteId, can.print])

  const openDialog = useCallback(
    (next: OrderDialog | null) => {
      writeKey.current = next ? newIdempotencyKey() : null
      setProblem(null)
      setDialog(next)
      if (next?.kind === 'rolls') readCandidates()
      if (next?.kind === 'print') readPrinters()
      if (next?.kind === 'reconcile') {
        setReconcile(NO_RECONCILE)
        readRecon()
      }
    },
    [readCandidates, readPrinters, readRecon],
  )

  /** One write: the dialog's key (kept for a retry of the same write), the record read again, a notice. */
  const write = useCallback(
    async <T,>(run: (key: string) => Promise<T>, done: (answer: T) => CutOrderRecordModel['notice'], options: { keepDialog?: boolean; /** owr-ov-c5c6-web: warnings only → the kit's window */ anyway?: (warnings: OverrideWarning[]) => void } = {}) => {
      const key = writeKey.current ?? newIdempotencyKey()
      writeKey.current = key
      setBusy(true)
      setProblem(null)
      try {
        const answer = await run(key)
        writeKey.current = options.keepDialog ? newIdempotencyKey() : null
        if (!options.keepDialog) setDialog(null)
        setNotice(done(answer))
        void load()
        return answer
      } catch (error) {
        writeKey.current = newIdempotencyKey()
        const warnings = options.anyway ? overrideWarningsOf(error) : null
        if (warnings && options.anyway) options.anyway(warnings)
        else setProblem(orderProblem(error))
        return null
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  /** owr-ov-c5c6-web (C61, C62): the window's act — the same allocation with the reason; it stays open only for new warnings. */
  const runAnyway = async (override: OverrideInput) => {
    const held = anyway
    if (!held || anywayBusy) return
    setAnywayBusy(true)
    await held.send(override)
    setAnywayBusy(false)
    setAnyway((now) => (now === held ? null : now))
  }

  const value: Record_ | null = record.value
  // owr-ov-c5c6-web (C61): the rolls a quality concession passes are offered to who may pass it (with their plies).
  const offered = useMemo(() => (candidates.value ? { ...candidates, value: offeredCandidates(candidates.value, can) } : candidates), [candidates, can])
  const model: CutOrderRecordModel = { prefix, can, tab, timeZone: pageTimeZone(), record, recon, dialog, candidates: offered, printers, reconcile, shown, busy, problem, notice, customerNames: session.permissions.includes('parties.view') }

  return (
    <>
      <CutOrderRecordView
        model={model}
        actions={{
          onRetry: () => void load(),
          onRetryPart: (part) => (part === 'recon' ? readRecon() : part === 'candidates' ? readCandidates() : readPrinters()),
          onDialog: openDialog,
          // owr-s5-gh-plies (glitch hunt S5-05): the plies one lay plans, with the reason.
          onChangePlies: (layId, plies, reason) => {
            const seq = value?.lays.find((lay) => lay.id === layId)?.seq ?? 0
            if (value) void write((key) => changeLayPlies(api, value.cutOrder.id, layId, { version: value.cutOrder.version, plies, reason }, key), () => ({ tone: 'success', words: phrase('notice.pliesChanged', { seq, plies }) }))
          },
          onRelease: () => {
            if (!value) return
            writeKey.current = newIdempotencyKey()
            void write((key) => releaseCutOrder(api, value.cutOrder.id, value.cutOrder.version, key), (answer) => ({ tone: 'success', words: phrase('notice.released', { number: answer.cutOrder.number, count: answer.tickets.filter((ticket) => ticket.status === 'OPEN').length }) }))
          },
          onBack: (reason) => value && void write((key) => unreleaseCutOrder(api, value.cutOrder.id, { version: value.cutOrder.version, reason }, key), (answer) => ({ tone: 'success', words: phrase('notice.back', { number: answer.cutOrder.number }) })),
          onCancel: (reason) => value && void write((key) => cancelCutOrder(api, value.cutOrder.id, { version: value.cutOrder.version, reason }, key), (answer) => ({ tone: 'success', words: phrase('notice.cancelled', { number: answer.cutOrder.number }) })),
          // owr-s5-gh-lay (glitch hunt S5-04): a lay that will not be cut; a new ticket for a lay (or a leather cut order) left without one.
          onCancelLay: (layId, reason) => {
            const seq = value?.lays.find((lay) => lay.id === layId)?.seq ?? 0
            if (value) void write((key) => cancelLay(api, value.cutOrder.id, layId, { version: value.cutOrder.version, reason }, key), (answer) => ({ tone: 'success', words: answer.cutOrder.status === 'CUT' ? phrase('notice.layCancelledCut', { seq, number: answer.cutOrder.number }) : answer.cutOrder.status === 'CANCELLED' ? phrase('notice.layCancelledOrder', { seq, number: answer.cutOrder.number }) : phrase('notice.layCancelled', { seq }) }))
          },
          onNewTicket: (layId) => {
            if (!value || busy) return
            const before = new Set(value.tickets.map((ticket) => ticket.id))
            void write(
              (key) => newTicket(api, value.cutOrder.id, { version: value.cutOrder.version, ...(layId ? { layId } : {}) }, key),
              (answer) => ({ tone: 'success', words: phrase('notice.ticketMade', { number: answer.tickets.find((ticket) => !before.has(ticket.id))?.number ?? '—' }) }),
            )
          },
          onAllocate: (layId, rolls) => {
            const lay = value?.lays.find((row) => row.id === layId)
            if (!value || !lay) return
            // owr-ov-c5c6-web (C61, C62): warnings only open the kit's window; its act is this Allocate's own, sent again with the reason.
            const words = t('rolls.go', { count: rolls.length })
            const send = (override?: OverrideInput): Promise<unknown> =>
              write(
                (key) => allocateRolls(api, value.cutOrder.id, layId, { version: lay.version, rolls, ...(override ? { override } : {}) }, key),
                () => ({ tone: 'success', words: phrase('notice.allocated', { count: rolls.length, seq: lay.seq, plies: rolls.reduce((sum, roll) => sum + roll.plies, 0) }) }),
                { anyway: (warnings) => setAnyway({ warnings: allocationWarningsOf(warnings, t), words, send }) },
              )
            void send()
          },
          onRemoveRoll: (layId, layRollId) => {
            const lay = value?.lays.find((row) => row.id === layId)
            const roll = lay?.rolls.find((row) => row.id === layRollId)
            if (!value || !lay || !roll) return
            writeKey.current = newIdempotencyKey()
            void write(
              (key) => removeLayRoll(api, value.cutOrder.id, layId, layRollId, lay.version, key),
              () => ({ tone: 'success', words: phrase('notice.removed', { code: roll.code, seq: lay.seq }) }),
              { keepDialog: true },
            ).then((answer) => answer && readCandidates())
          },
          onPrint: (ticketIds, printerId, language) => {
            void (async () => {
              setBusy(true)
              setProblem(null)
              let printed = 0
              let last: PrintAnswer | null = null
              // owr-s5-gh-office-p2 (glitch hunt S5-23): what went out before a failure is never printed again by a second Print.
              const sent: string[] = []
              try {
                // One after the other: one print job (and one key) each.
                for (const ticketId of ticketIds) {
                  last = await printTicket(api, ticketId, { ...(printerId !== undefined ? { printerId } : {}), language }, newIdempotencyKey())
                  sent.push(ticketId)
                  if (last.job) printed += 1
                }
                setDialog(null)
                if (printerId === null && last) {
                  setShown(last)
                  setNotice(null)
                } else {
                  setNotice(printed === ticketIds.length ? { tone: 'success', words: phrase('notice.printed', { count: printed }) } : { tone: 'warning', words: phrase('notice.notPrinted', { count: ticketIds.length - printed }) })
                  if (printed < ticketIds.length && last) setShown(last)
                }
                void load()
              } catch (error) {
                setProblem(orderProblem(error))
                // owr-s5-gh-office-p2 (S5-23): the record read again (printed ones say so), the window keeps only the ones not sent.
                if (sent.length > 0) setDialog((now) => (now?.kind === 'print' ? { ...now, ticketIds: now.ticketIds.filter((id) => !sent.includes(id)) } : now))
                void load()
              } finally {
                setBusy(false)
              }
            })()
          },
          onVoid: (ticketId, reason, replace) => {
            const ticket = value?.tickets.find((row) => row.id === ticketId)
            if (!ticket) return
            void write(
              (key) => voidTicket(api, ticketId, { version: ticket.version, reason, replace }, key),
              (answer) => ({ tone: 'success', words: answer.replacement ? phrase('notice.voidedReplaced', { number: answer.voided.number, replacement: answer.replacement.number }) : phrase('notice.voided', { number: answer.voided.number }) }),
            )
          },
          onReconcileDraft: setReconcile,
          onReconcile: () => {
            const current = recon.value
            if (!current) return
            void write(
              (key) => reconcileCutOrder(api, current.cutOrder.id, reconcileBody(current, reconcile), key),
              (answer) => {
                setRecon({ value: answer, problem: null })
                return { tone: 'success', words: phrase('notice.reconciled', { number: answer.cutOrder.number, ordered: answer.garments.ordered, cut: answer.garments.cut }) }
              },
            )
          },
          onDismissNotice: () => setNotice(null),
          onDismissShown: () => setShown(null),
        }}
      />
      {anyway && <DoItAnywayWindow open onClose={() => (anywayBusy ? undefined : setAnyway(null))} warnings={anyway.warnings} act={{ words: anyway.words, busy: anywayBusy, run: (override) => void runAnyway(override) }} />}
    </>
  )
}
