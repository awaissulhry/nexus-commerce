'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { createShipment } from '../shipments/api'
import { useLive } from '../shipments/hooks'
import { PAPERS_NS } from '../papers-needed/model'
import { useAskForPaper } from '../papers-needed/use-ask'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import type { DoorDraft, Passed } from '../leaving/door'
import { useDoor } from '../leaving/use-door'
import { recordCollection } from '../shipments/collection/api'
import { addLabelFile, finishNewPack, finishPack, leaveBox, openBox, papersOf, readNewPack, readPack, takeBackPack, type Finished, type PackFacts } from './api'
import { bodyOf, createsOf, draftOf, eachBody, packHeld, packProblem, PACK_NS, papersSaid, printsItself, waitsSaid, type PackDraft, type PackFor, type PackProblem } from './model'
import { PackWindowView } from './view/PackWindowView'

/**
 * "Pack…": one window from "ready" to the paper and the label. Mounted only while open, by any page (Shipping, the order, the shipment).
 *
 *   it is read      what the app knows; a shipment that is there is opened for me (one packer for one box: "Pia packs it now")
 *   one press       packed, the delivery note with its number, the box labels, or all of it with "It leaves now"
 *   the papers      print on the site's printers, else open as one PDF (the tab opens on the press itself)
 *   the message     carries Undo: the note is annulled and the boxes are open again; a shipment the press made goes too
 */
export interface PackWindowProps {
  readonly target: PackFor
  readonly onClose: () => void
  /** Something was made, packed or taken back: read yours again. */
  readonly onDone?: () => void
}

/** A paper that did not come out. */
const MISSING_PAPER: readonly string[] = ['done.noteNotPrinted', 'done.labelNotPrinted', 'done.nothingPrinted', 'done.noteNotReady', 'done.notOpened']

export function PackWindow(props: PackWindowProps): ReactElement {
  return (
    <WithMessages namespaces={[PACK_NS, PAPERS_NS]}>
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
  const [facts, setFacts] = useState<PackFacts | null>(null)
  const [draft, setDraft] = useState<PackDraft | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const [other, setOther] = useState<{ readonly name: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PackProblem | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const door = useDoor({ busy, act: t('act.both'), who: 'later' })
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)
  const opened = useRef(false)
  const shipmentId = target.kind === 'shipment' ? target.shipmentId : null

  // ── reading ──
  const turn = useRef(0)
  const read = useCallback(
    async (way: PackDraft['way'], warehouseId: string | null, keep: PackDraft | null) => {
      const mine = ++turn.current
      setReadFailed(false)
      try {
        const next = target.kind === 'shipment' ? await readPack(api, target.shipmentId) : await readNewPack(api, createsOf(target, { way: way === 'EACH' ? 'EACH' : way, warehouseId })[0]!)
        if (mine !== turn.current) return
        setFacts(next)
        setDraft(keep ? { ...keep, way, warehouseId } : { ...draftOf(next, locale), way })
        setOther(next.packer && !next.packer.mine ? { name: next.packer.name } : null)
      } catch (error) {
        if (mine !== turn.current) return
        // Orders that can not travel together still go one by one.
        if (target.kind === 'orders' && target.orders.length > 1 && way === 'TOGETHER') return void read('EACH', warehouseId, keep)
        setProblem(packProblem(error))
        setReadFailed(true)
      }
    },
    [api, locale, target],
  )
  useEffect(() => void read('TOGETHER', null, null), [read])
  const whoPacks = () => {
    if (shipmentId) readPack(api, shipmentId).then((next) => setOther(next.packer && !next.packer.mine ? { name: next.packer.name } : null), () => undefined)
  }
  useLive((change) => {
    if (shipmentId && change.type === 'shipment.packer_changed' && Object.values(change.fields).includes(shipmentId)) whoPacks()
  }, whoPacks)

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
        if (takeOver) setProblem(packProblem(error))
      }
    },
    [api, shipmentId],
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
  const press = async (passed: Passed = {}, who: DoorDraft | null = null) => {
    if (!facts || !draft || held) return
    const creates = target.kind === 'orders' ? createsOf(target, draft) : []
    const each = draft.way === 'EACH' && target.kind === 'orders'
    // What the door asked and the person passed goes with what the window said before the press.
    const passedIn = (own: readonly OrderWarningKind[] | undefined) => {
      const overrides = [...new Set([...(own ?? []), ...(passed.overrides ?? [])])]
      return { ...(overrides.length > 0 ? { overrides } : {}), ...(passed.override ? { override: passed.override } : {}) }
    }
    const work = target.kind === 'shipment' ? [{ body: { ...bodyOf(facts, draft), ...passedIn(bodyOf(facts, draft).overrides) }, create: null }] : creates.map((create) => ({ create, body: { ...(each ? eachBody(facts, draft, create.salesOrderId) : bodyOf(facts, draft)), ...passedIn(bodyOf(facts, draft).overrides) } }))
    const text = JSON.stringify(work)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    const base = key.current.key
    setBusy(true)
    setProblem(null)
    const done: Finished[] = []
    let labelFailed = false
    let paperFailed: unknown = null
    const run = async (): Promise<Uint8Array | null> => {
      for (const [index, entry] of work.entries()) {
        const own = work.length > 1 ? `${base}.${index}` : base
        done.push(entry.create ? await finishNewPack(api, entry.create, entry.body, own) : await finishPack(api, shipmentId!, facts.shipment!.version, entry.body, own))
      }
      if (file && done[0]) await addLabelFile(api, done[0].shipment.id, file).catch(() => void (labelFailed = true))
      if (printsItself(facts) && !file) return null
      return papersOf(api, done.map((entry) => entry.shipment.id)).catch((error: unknown) => {
        paperFailed = error
        throw error
      })
    }
    let failed: unknown = null
    try {
      if (printsItself(facts) && !file) await run()
      else await openPdfWhenMade(async () => (await run())!, `${facts.shipment?.number ?? 'shipping'}.pdf`)
    } catch (error) {
      failed = error
    } finally {
      setBusy(false)
    }
    if (done.length === 0) {
      const order = target.kind === 'orders' ? target.orders[0] : undefined
      if (door.ask(failed, { id: shipmentId ?? '', orderId: order?.id, number: facts.shipment?.number ?? order?.number ?? '' }, (next, said) => void press(next, said), passed)) return
      door.close()
      const said = packProblem(failed)
      setProblem(said)
      if (said.reload) void read(draft.way, draft.warehouseId, null)
      return
    }
    // It is packed, whatever became of the print: the message says what is true, and Undo takes all of it back.
    key.current = null
    opened.current = false
    door.close()
    // Who fetched the goods is kept once they are packed and gone (before it, there is nothing to write it on).
    if (who?.who.name.trim() && done.every((entry) => entry.left)) for (const entry of done) void recordCollection(api, entry.shipment.id, { collectedByName: who.who.name.trim(), ...(plateOf(who.who.plate) ? { vehiclePlate: plateOf(who.who.plate) } : {}) }, newIdempotencyKey()).catch(() => undefined)
    onDone?.()
    onClose()
    const made = target.kind === 'orders'
    const left = done.every((entry) => entry.left)
    const openedAs = printsItself(facts) && !file ? null : !failed ? 'yes' : paperFailed && packProblem(paperFailed).key === 'problem.NOTE_NOT_READY' ? 'notReady' : 'no'
    const papers = papersSaid(done, openedAs)
    // With goods that left, the paper is said only when it did not come: the driver still stands there.
    const short = left && MISSING_PAPER.includes(papers)
    const waits = waitsSaid(done)
    // Of several orders one was refused: which stop it was stays said, the rest is made.
    const whyNot = (error: unknown): string => {
      const said = packProblem(error)
      return said.detail ?? t(said.key)
    }
    const words = [t(left ? 'done.left' : papers, { number: numbersOf(done) }), short ? t('done.beforeTheDriver') : null, waits ? t(waits) : null, labelFailed ? t('done.labelFile') : null, done.length < work.length ? t('done.some', { done: done.length, all: work.length }) : null, done.length < work.length ? whyNot(failed) : null].filter(Boolean).join(' ')
    // What left has its own way back (the shipment's); here only what is still here.
    if (left) return void toast(words, short ? 'danger' : 'success')
    doneWithUndo({
      message: words,
      undo: async (undoKey) => {
        for (const [index, entry] of done.entries()) await takeBackPack(api, entry.shipment.id, made ? { withShipment: true } : {}, done.length > 1 ? `${undoKey}.${index}` : undoKey)
      },
      undone: t('done.undone', { number: numbersOf(done) }),
      refusal: (error) => {
        const why = packProblem(error)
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
      for (const create of createsOf(target, draft)) await createShipment(api, create, newIdempotencyKey())
      toast(t('done.draft'), 'success')
      onDone?.()
      onClose()
    } catch (error) {
      setProblem(packProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PackWindowView
        model={{ target, facts, readFailed, draft, other, held, busy, problem, file: file?.name ?? null, prefix: session.company ? companyPrefix(session.company.code) : '', asking: asking.busy }}
        actions={{
          onClose: () => (busy ? undefined : onClose()),
          onRetry: () => void read(draft?.way ?? 'TOGETHER', draft?.warehouseId ?? null, draft),
          onDraft: change,
          onTakeOver: () => void takeBox(true),
          onFile: setFile,
          onPack: () => void press(),
          onAsk: asking.ask,
          onDraftOnly: () => void draftOnly(),
        }}
      />
      {door.window}
    </>
  )
}
