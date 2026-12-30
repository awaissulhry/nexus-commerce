'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Printer } from 'lucide-react'
import { plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../lib/api/client'
import { ApiError, isApiError } from '../../../lib/api/errors'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { printPdf } from '../../../lib/print-pdf'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { useWhere, WHERE_NS } from '../../sales/orders/record/shipments/ways/use-where'
import { asksWhere } from '../../sales/orders/record/shipments/ways/where'
import { createShipment, type NewShipmentBody } from '../shipments/api'
import { useLive } from '../shipments/hooks'
import { creditHoldOf, inForce } from '../shipments/holds/model'
import { useCreditYes } from '../shipments/holds/use-credit-yes'
import { useShipmentHolds } from '../shipments/holds/use-holds'
import { CREDIT_NS } from '../shipments/holds/view/CreditYes'
import { depthAbilitiesOf } from '../shipments/queue/shared/depth'
import { LEAVING_NS } from '../leaving/model'
import { PAPERS_NS } from '../papers-needed/model'
import { useAskForPaper } from '../papers-needed/use-ask'
import { doorStopsOf, nameOf, takerOf, type DoorDraft, type Passed } from '../leaving/door'
import { useDoor } from '../leaving/use-door'
import { newLabelsCame, noteCame } from '../leaving/labels-came'
import { useNoteLate } from '../leaving/use-note-late'
import { addLabelFile, finishNewPack, finishPack, leaveBox, openBox, papersOf, readNewPack, readPack, takeBackPack, type Finished, type PackFacts } from './api'
import { bodyOf, companyNeedHref, createsOf, draftKept, draftOf, eachBody, labelsCame, labelWaits, leavesWith, noSaid, packHeld, packProblem, PACK_NS, paperLabels, papersSaid, printsItself, printsNext, waitsSaid, type PackDraft, type PackFor, type PackProblem, overSaid } from './model'
import { notMade, packRound, type PackWork, type Stopped } from './round'
import { packVersion } from './version-now'
import { PackWindowView } from './view/PackWindowView'

/**
 * "Pack…": one window from "ready" to the paper and the label. Mounted only while open, by any page (Shipping, the order, the shipment).
 *
 *   where to        asked when an order was taken before anybody knew it; the order takes the answer
 *   it is read      what the app knows; a shipment that is there is opened for me (one packer for one box: "Pia packs it now")
 *   it is held      why, and the way out in the same window: the yes to the credit, or the question for it; a person's hold leads to the shipment
 *   one press       packed, the delivery note with its number, the box labels, or all of it with "It leaves now"
 *   the papers      print on the site's printers, else open as one PDF (the tab opens on the press itself)
 *   the message     carries "Print" while a paper still has to be printed, and Undo: the note is annulled and the boxes are open again; a shipment the press made goes too
 */
export interface PackWindowProps {
  readonly target: PackFor
  readonly onClose: () => void
  /** Something was made, packed or taken back: read yours again. */
  readonly onDone?: () => void
}

/** A reading of its own that failed is tried again after this long. */
const AGAIN_MS = 5_000
/** Nothing answered, or the server had a fault of its own. */
const noAnswer = (error: unknown): boolean => !isApiError(error) || error.kind === 'unavailable' || error.kind === 'internal' || error.kind === 'rate_limited'

/** A paper that did not come out. */
const MISSING_PAPER: readonly string[] = ['done.noteNotPrinted', 'done.labelNotPrinted', 'done.nothingPrinted', 'done.noteNotReady', 'done.notOpened']

/** The label's file did not come, or it came and cannot be read; false: all is well, or there is none. */
type LabelFailed = false | 'away' | 'unreadable'

export function PackWindow(props: PackWindowProps): ReactElement {
  return (
    <WithMessages namespaces={[PACK_NS, PAPERS_NS, LEAVING_NS, CREDIT_NS, ...WHERE_NS]}>
      <Container {...props} />
    </WithMessages>
  )
}

const numbersOf = (done: readonly Finished[]): string => done.map((entry) => entry.shipment.number).join(', ')

function Container({ target: asked, onClose, onDone }: PackWindowProps): ReactElement {
  // A page may name the target anew at every drawing: it is the same one until its words change, and is read once.
  const named = JSON.stringify(asked)
  const target = useMemo(() => JSON.parse(named) as PackFor, [named])
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(PACK_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const noteLate = useNoteLate()
  const [facts, setFacts] = useState<PackFacts | null>(null)
  const [draft, setDraft] = useState<PackDraft | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const [other, setOther] = useState<{ readonly name: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PackProblem | null>(null)
  const [file, setFile] = useState<File | null>(null)
  /** What this window made so far, by its goods' name; and the key of each try: the same body sent again is never packed twice. */
  const finished = useRef(new Map<string, Finished>())
  const keys = useRef(new Map<string, { readonly body: string; readonly key: string }>())
  /** Why each order that is not packed stays, by its name; taken away when it is packed after all. */
  const stays = useRef(new Map<string, unknown>())
  const lastWorks = useRef<readonly PackWork[]>([])
  const door = useDoor({
    busy,
    act: t(facts && draft && leavesWith(facts, draft) ? 'act.leaves' : 'act.both'),
    who: 'later',
    // Of several orders some are packed already: closing the question ends the press with those, and says why the others stay.
    onDismiss: () => (finished.current.size > 0 ? conclude({ opened: facts && printsItself(facts) && !file ? null : 'no', labelFailed: false }) : undefined),
  })
  const opened = useRef(false)
  const shipmentId = target.kind === 'shipment' ? target.shipmentId : null

  // ── reading ──
  const turn = useRef(0)
  const later = useRef<ReturnType<typeof setTimeout> | null>(null)
  const again = useRef(() => undefined as void)
  useEffect(
    () => () => {
      // The window is closed: an answer that is still on its way is nobody's any more, and asks nothing again.
      turn.current += 1
      if (later.current) clearTimeout(later.current)
    },
    [],
  )
  /** What was read last: what is typed was typed for its boxes. */
  const seen = useRef<PackFacts | null>(null)
  /** The version it has since a label was printed in the door's question. Null: the one that was read. */
  const moved = useRef<number | null>(null)
  /** Where the goods of an order go that has no delivery address, and what is read again when it is said. */
  const given = useRef<string | null>(null)
  const readsOn = useRef(() => undefined as void)
  const where = useWhere((addressId) => {
    given.current = addressId
    where.done()
    readsOn.current()
  })
  const askWhere = useRef(where.ask)
  askWhere.current = where.ask
  /** A new shipment; the address goes with those only that have none. */
  const going = useCallback(async <T,>(create: NewShipmentBody, call: (create: NewShipmentBody) => Promise<T>): Promise<T> => {
    try {
      return await call(create)
    } catch (error) {
      if (given.current === null || !asksWhere(error)) throw error
      return call({ ...create, shipToAddressId: given.current })
    }
  }, [])
  const read = useCallback(
    async (way: PackDraft['way'], warehouseId: string | null, keep: PackDraft | null, /** Nobody pressed for it: when it fails, what stands here stays, and it is tried again a little later. */ quiet = false) => {
      if (later.current) clearTimeout(later.current)
      const mine = ++turn.current
      setReadFailed(false)
      try {
        const next = target.kind === 'shipment' ? await readPack(api, target.shipmentId) : await going(createsOf(target, { way: way === 'EACH' ? 'EACH' : way, warehouseId })[0]!, (create) => readNewPack(api, create))
        if (mine !== turn.current) return
        moved.current = null
        setFacts(next)
        // What is typed NOW stays, not what was there when the reading began: somebody may type while it is on its way.
        const before = seen.current
        setDraft((now) => (keep ? { ...draftKept(now ?? keep, before, next, locale), way, warehouseId } : { ...draftOf(next, locale), way }))
        seen.current = next
        setOther(next.packer && !next.packer.mine ? { name: next.packer.name } : null)
      } catch (error) {
        if (mine !== turn.current) return
        // No answer: once more, a little later. A no (the right is gone, the goods are not there any more) is said, as after a press.
        if (quiet && noAnswer(error)) return void (later.current = setTimeout(() => again.current(), AGAIN_MS))
        if (target.kind === 'orders' && given.current === null && asksWhere(error)) {
          readsOn.current = () => void read(way, warehouseId, keep)
          return askWhere.current(target.orders[0]!.partyId)
        }
        // Orders that can not travel together still go one by one.
        if (target.kind === 'orders' && target.orders.length > 1 && way === 'TOGETHER') return void read('EACH', warehouseId, keep)
        setProblem(packProblem(error, locale))
        setReadFailed(true)
      }
    },
    [api, going, locale, target],
  )
  useEffect(() => void read('TOGETHER', null, null), [read])
  // The pieces are gone: the list behind the window is read again at once, so what the window says of it is true.
  const listAgain = useRef(onDone)
  listAgain.current = onDone
  const taken = problem?.key === 'problem.TAKEN'
  useEffect(() => void (taken && listAgain.current?.()), [taken])
  const whoPacks = () => {
    if (shipmentId) readPack(api, shipmentId).then((next) => setOther(next.packer && !next.packer.mine ? { name: next.packer.name } : null), () => undefined)
  }
  /** Read again by itself, with what is typed: goods on a shipment may be held, or free, since then. */
  again.current = () => void (shipmentId && draft && read(draft.way, draft.warehouseId, draft, true))
  useLive((change) => {
    if (!shipmentId || !Object.values(change.fields).includes(shipmentId)) return
    if (change.type === 'shipment.packer_changed') whoPacks()
    else if (change.type === 'shipment.hold_placed' || change.type === 'shipment.hold_released') again.current()
    // The line was cut for a while: it may be held, or free, since then.
  }, () => again.current())

  // ── it is on hold: why, and the way out ──
  const can = useMemo(() => depthAbilitiesOf(session.permissions), [session.permissions])
  const heldId = facts?.hold ? shipmentId : null
  const { holds, actions: holdActs } = useShipmentHolds(heldId ?? '', facts?.shipment?.version ?? 0, can)
  const forCredit = heldId ? creditHoldOf(holds) : null
  const credit = useCreditYes(facts?.shipment ? { id: facts.shipment.id, number: facts.shipment.number, customer: facts.customer.name } : null, forCredit, can.manage, () => {
    holdActs.onRetry?.()
    again.current()
  })
  const byHand = heldId && holds ? inForce(holds)[0] : undefined

  // ── one packer: the box is mine while this window is open ──
  const takeBox = useCallback(
    async (takeOver: boolean) => {
      if (!shipmentId) return
      try {
        await openBox(api, shipmentId, takeOver)
        opened.current = true
        setOther(null)
      } catch (error) {
        // Somebody has it: the window says who, from what it read; any other problem shows with the press.
        if (takeOver) setProblem(packProblem(error, locale))
      }
    },
    [api, locale, shipmentId],
  )
  useEffect(() => {
    void takeBox(false)
    return () => {
      if (shipmentId && opened.current) void leaveBox(api, shipmentId).catch(() => undefined)
    }
  }, [api, shipmentId, takeBox])

  const asking = useAskForPaper(shipmentId ? { shipmentId } : { salesOrderId: target.kind === 'orders' ? target.orders[0]!.id : '' }, () => {
    if (draft) void read(draft.way, draft.warehouseId, draft)
  })

  const change = (next: PackDraft) => {
    setProblem(null)
    if (draft && facts && target.kind === 'orders' && next.way !== draft.way) {
      setDraft(next)
      void read(next.way, next.warehouseId ?? facts.warehouses[0]?.siteId ?? null, next)
      return
    }
    setDraft(next)
  }
  const held = facts && draft ? packHeld({ target, facts, draft, busy, other: other !== null }) : null

  // ── the press ──
  const press = async (answers: ReadonlyMap<string, Passed> | null = null, who: DoorDraft | null = null) => {
    if (!facts || !draft || held) return
    const works: PackWork[] =
      target.kind === 'shipment'
        ? [{ create: null, body: bodyOf(facts, draft), item: { id: target.shipmentId, number: facts.shipment?.number ?? '', unpacked: facts.shipment?.status !== 'PACKED' } }]
        : createsOf(target, draft).map((create) => ({
            create,
            body: draft.way === 'EACH' ? eachBody(facts, draft, create.salesOrderId) : bodyOf(facts, draft),
            item: { id: '', orderIds: create.salesOrderIds ?? [create.salesOrderId], number: target.orders.filter((order) => (create.salesOrderIds ?? [create.salesOrderId]).includes(order.id)).map((order) => order.number).join(', ') },
          }))
    // Who fetches the goods goes with the press itself: they never leave without the name.
    const collectedBy = (work: PackWork) => {
      const taker = who ? takerOf(who, work.item) : null
      return taker?.name.trim() ? { name: taker.name.trim(), ...(plateOf(taker.plate) ? { plate: plateOf(taker.plate) } : {}) } : null
    }
    lastWorks.current = works
    for (const name of answers?.keys() ?? []) stays.current.delete(name)
    // A press from the window itself begins anew: only what is made stays made.
    if (!answers) stays.current.clear()
    setBusy(true)
    setProblem(null)
    let labelFailed: LabelFailed = false
    let paper: 'yes' | 'note' | 'notReady' | 'no' | null = printsItself(facts) && !file ? null : 'yes'
    let asked: readonly Stopped[] = []
    const run = async (): Promise<Uint8Array | null> => {
      if (shipmentId && facts.shipment) moved.current = await packVersion(api, who, shipmentId, facts, moved.current ?? facts.shipment.version)
      const round = await packRound<Finished>({
        works,
        made: finished.current,
        ...(answers ? { answers } : {}),
        skips: new Set(stays.current.keys()),
        asks: (error) => doorStopsOf(error) !== null,
        finish: (work, own) => {
          const taker = collectedBy(work)
          const body = taker ? { ...own, collectedBy: taker } : own
          const keyOf = (create: NewShipmentBody | null): string => {
            const text = JSON.stringify([create, body])
            const name = nameOf(work.item)
            if (keys.current.get(name)?.body !== text) keys.current.set(name, { body: text, key: newIdempotencyKey() })
            return keys.current.get(name)!.key
          }
          return work.create ? going(work.create, (create) => finishNewPack(api, create, body, keyOf(create))) : finishPack(api, shipmentId!, moved.current ?? facts.shipment!.version, body, keyOf(null))
        },
      })
      asked = round.asked
      for (const stopped of [...round.asked, ...(round.failed ? [round.failed] : [])]) stays.current.set(nameOf(stopped.work.item), stopped.error)
      // Something is asked: the papers come after the answer, all together.
      if (asked.length > 0) throw asked[0]!.error
      const done = [...finished.current.values()]
      if (done.length === 0) throw round.failed?.error ?? [...stays.current.values()][0]
      if (file) await addLabelFile(api, done[0]!.shipment.id, file).catch((error: unknown) => void (labelFailed = error instanceof ApiError && error.issues.some((issue) => issue.path === 'refusal/LABEL_UNREADABLE') ? 'unreadable' : 'away'))
      if (paper === null) return null
      const came = labelsCame(done)
      // The courier's own label goes with the note: then there is a label to print all the same.
      if (came && !file) paper = 'note'
      return papersOf(api, done.map((entry) => entry.shipment.id), { labels: paperLabels(done) }).catch((error: unknown) => {
        paper = packProblem(error).key === 'problem.NOTE_NOT_READY' ? 'notReady' : 'no'
        throw error
      })
    }
    let failed: unknown = null
    try {
      if (paper === null) await run()
      else await openPdfWhenMade(async () => (await run())!, `${facts.shipment?.number ?? 'shipping'}.pdf`)
    } catch (error) {
      failed = error
    } finally {
      setBusy(false)
    }
    if (asked.length > 0 && door.askAll(asked.map(({ work, error, before }) => ({ error, item: work.item, before })), (next, said) => void press(next, said))) return
    if (finished.current.size === 0) {
      door.close()
      const said = packProblem(failed, locale)
      // One by one: only the pieces of the order that stopped the press are gone, so it is named.
      const gone = said.key === 'problem.TAKEN' && draft.way === 'EACH' ? ([...stays.current].find(([, error]) => error === failed)?.[0] ?? null) : null
      setProblem(gone === null ? said : { ...said, detail: gone })
      if (said.reload) void read(draft.way, draft.warehouseId, null)
      return
    }
    conclude({ opened: failed && (paper === 'yes' || paper === 'note') ? 'no' : paper, labelFailed })
  }
  /** It is packed, whatever became of the print: the message says what is true, and Undo takes all of it back. */
  const conclude = ({ opened: openedAs, labelFailed }: { readonly opened: 'yes' | 'note' | 'notReady' | 'no' | null; readonly labelFailed: LabelFailed }) => {
    if (!facts) return
    const done = [...finished.current.values()]
    opened.current = false
    door.close()
    onDone?.()
    onClose()
    const made = target.kind === 'orders'
    const left = done.every((entry) => entry.left)
    const papers = papersSaid(done, openedAs)
    // With goods that left, the paper is said only when it did not come: the driver still stands there.
    const short = left && MISSING_PAPER.includes(papers)
    const waits = waitsSaid(done)
    const refused = noSaid(done, locale)
    const forLabel = labelWaits(done)
    // Goods that stay for their new label say that already.
    const over = overSaid(done.filter((entry) => !forLabel.includes(entry)))
    // Of several orders some stay: each with its own reason, and those nobody tried any more.
    const open = notMade(lastWorks.current, finished.current, stays.current)
    const whyNot = (error: unknown): string => {
      const asks = doorStopsOf(error)
      if (asks) return asks.map((stop) => (stop.said ? stop.said[locale === 'it' ? 'it' : 'en'] : stop.words)).join(' ')
      const said = packProblem(error, locale)
      return said.detail ?? t(said.key)
    }
    const words = [t(left ? 'done.left' : papers, { number: numbersOf(done) }), short ? t('done.beforeTheDriver') : null, over ? t('done.over', { boxes: over }) : null, waits ? t(waits) : null, refused ? t('done.waitsNo', { why: refused }) : null, forLabel.length > 0 ? t('done.waitsLabel', { number: numbersOf(forLabel) }) : null, labelFailed ? t(labelFailed === 'unreadable' ? 'done.labelUnreadable' : 'done.labelFile') : null, open.length > 0 ? t('done.some', { done: done.length, all: lastWorks.current.length }) : null, ...open.filter((entry) => entry.tried).map((entry) => t('done.stays', { number: entry.number, why: whyNot(entry.error) })), open.some((entry) => !entry.tried) ? t('done.notTried', { numbers: open.filter((entry) => !entry.tried).map((entry) => entry.number).join(', ') }) : null].filter(Boolean).join(' ')
    // A label sent to a printer is no label on the box: a silent printer is said while the box is still there, or the driver.
    for (const { shipment, labels } of done)
      void newLabelsCame(api, shipment.id, [...(labels.boxIds ?? []), ...(labels.coming ?? [])]).then((said) => (said === 'LATE' ? toast(t('done.labelNotOut', { number: shipment.number }), 'danger', { duration: 15_000 }) : undefined))
    // Nor is a delivery note sent to the paper printer with the driver.
    for (const { shipment, note } of done) if (note.printed) void noteCame(api, shipment.id).then((said) => (said === 'LATE' ? noteLate(shipment) : undefined))
    // What left has its own way back (the shipment's); here only what is still here.
    if (left) return void toast(words, short ? 'danger' : 'success')
    const ids = done.map((entry) => entry.shipment.id)
    const print = () => void papersOf(api, ids, { labels: paperLabels(done) }).then(printPdf).catch(() => toast(t('done.printFailed'), 'danger'))
    const next = printsNext(papers)
    doneWithUndo({
      message: words,
      act: next ? (
        <Button size="sm" onClick={print}>
          <Printer size={14} aria-hidden /> {t('done.print')}
        </Button>
      ) : null,
      // Who has to print has a moment more.
      ...(next || forLabel.length > 0 ? { seconds: 20 } : {}),
      undo: async (undoKey) => {
        for (const [index, entry] of done.entries()) await takeBackPack(api, entry.shipment.id, made ? { withShipment: true } : {}, done.length > 1 ? `${undoKey}.${index}` : undoKey)
      },
      undone: t('done.undone', { number: numbersOf(done) }),
      refusal: (error) => {
        const why = packProblem(error, locale)
        return why.detail ?? t(why.key)
      },
      onAnswer: () => onDone?.(),
    })
  }

  /** Goods nobody planned yet, only planned: today's draft, to pack later. */
  const draftOnly = async () => {
    if (!draft || target.kind !== 'orders') return
    setBusy(true)
    setProblem(null)
    try {
      for (const create of createsOf(target, draft)) await going(create, (body) => createShipment(api, body, newIdempotencyKey()))
      toast(t('done.draft'), 'success')
      onDone?.()
      onClose()
    } catch (error) {
      setProblem(packProblem(error, locale))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PackWindowView
        model={{ target, facts, where: where.model, readFailed, draft, other, held, busy, problem, file: file?.name ?? null, prefix: session.company ? companyPrefix(session.company.code) : '', ...(session.company && session.permissions.includes('companies.manage') ? { companyHref: (needs) => companyNeedHref(companyPrefix(session.company!.code), facts?.companyId ?? session.company!.id, needs) } : {}), asking: asking.busy, hold: forCredit?.yes ? { yes: { of: forCredit.yes, state: credit.state } } : byHand ? { by: byHand.placedBy, why: byHand.words } : null }}
        actions={{
          onClose: () => (busy ? undefined : onClose()),
          onRetry: () => void read(draft?.way ?? 'TOGETHER', draft?.warehouseId ?? null, draft),
          onDraft: change,
          onTakeOver: () => void takeBox(true),
          onFile: setFile,
          onPack: () => void press(),
          onAsk: asking.ask,
          onDraftOnly: () => void draftOnly(),
          credit: credit.actions,
          ...where.actions,
        }}
      />
      {where.window}
      {door.window}
      {credit.windows}
    </>
  )
}
