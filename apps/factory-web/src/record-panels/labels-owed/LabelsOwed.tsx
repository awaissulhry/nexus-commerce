'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../lib/api/client'
import { useT } from '../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../lib/session/context'
import { companyPrefix } from '../../lib/session/session'
import { useUndo } from '../../lib/undo/use-undo'
import { WithMessages } from '../i18n'
import { WithoutFibres } from '../without-fibres/WithoutFibres'
import { StandardLabelAct } from '../standard-label/StandardLabelAct'
import { labelsCame, labelsOfList, useLastLabels } from '../../lib/garment-labels-pdf'
import { printLabelsOwed, printNotGood, readLabelsOwed, sayFromElsewhere, sayLookedAt, takeBackElsewhere, takeBackLookedAt, type LabelsOwedRead, type OwedLine, type OwedSubject, type OwedWait } from './api'
import { LABELS_OWED_NS, owedRightsOf, printable, problemOf, saidOf } from './model'
import { LabelsOwedView, type ElsewhereDraft, type LabelsOwedAction } from './view/LabelsOwedView'
import { sized } from '../../lib/size'

/**
 * The labels still to print of one order, work order, shipment or basket, or of the whole company: a card on any page of the office, one line of
 * code. Nothing to say draws nothing. `guard`: the page's own code window (a release's signature, for "from elsewhere"); `version`: the page
 * read its record again, so this does too; `onChanged`: a label was printed or said, so the page reads again.
 *
 *   <LabelsOwed on={{ shipmentId }} guard={guard} version={shipment.version} onChanged={reload} />
 */
export interface LabelsOwedProps {
  readonly on: OwedSubject
  readonly guard: <T>(sentence: string, work: () => Promise<T>) => Promise<T>
  readonly version?: number | string | undefined
  readonly onChanged?: (() => void) | undefined
}

export function LabelsOwed(props: LabelsOwedProps) {
  return (
    <WithMessages namespaces={[LABELS_OWED_NS]}>
      <Owed {...props} />
    </WithMessages>
  )
}

function Owed({ on, guard, version, onChanged }: LabelsOwedProps) {
  const t = useT(LABELS_OWED_NS)
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [read, setRead] = useState<LabelsOwedRead | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [draft, setDraft] = useState<ElsewhereDraft | null>(null)
  const [waits, setWaits] = useState<readonly OwedWait[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const prefix = companyPrefix(session.company?.code ?? '')
  const rights = useMemo(() => owedRightsOf(session.permissions), [session.permissions])
  const { orderId, workOrderId, shipmentId, bundleId, companyId } = on
  const subject = useMemo<OwedSubject>(() => ({ ...(orderId ? { orderId } : {}), ...(workOrderId ? { workOrderId } : {}), ...(shipmentId ? { shipmentId } : {}), ...(bundleId ? { bundleId } : {}), ...(companyId ? { companyId } : {}) }), [orderId, workOrderId, shipmentId, bundleId, companyId])
  /** Labels made as a PDF a moment ago: one press prints the file again, and counts nothing. */
  const listed = labelsOfList(subject)
  const file = useLastLabels(listed)

  const load = useCallback(
    // Without an answer the card is not there: the pages it stands on say their own reads.
    (signal?: AbortSignal) => readLabelsOwed(api, subject, signal).then(setRead, () => undefined),
    [api, subject],
  )
  useEffect(() => {
    const abort = new AbortController()
    void load(abort.signal)
    return () => abort.abort()
  }, [load, version])

  const changed = async () => {
    await load()
    onChanged?.()
  }
  /** One act at a time; a press again after a lost answer is the same act. */
  const keys = useRef(new Map<string, string>())
  const act = async (name: string, work: (key: string) => Promise<void>) => {
    if (busy) return
    setBusy(name)
    setProblem(null)
    const key = keys.current.get(name) ?? newIdempotencyKey()
    keys.current.set(name, key)
    try {
      await work(key)
      keys.current.delete(name)
    } catch (error) {
      // The code window was closed: nothing was done, and nothing is said.
      if (error instanceof Error && error.name === 'StepUpCancelled') return
      const why = problemOf(error)
      if (why !== 'failed') keys.current.delete(name)
      setProblem(why)
      if (why === 'changed') await load()
    } finally {
      setBusy(null)
    }
  }

  const print = (name: string, workOrders: readonly string[], line?: OwedLine) =>
    act(name, async (key) => {
      let printed = 0
      let lost = false
      let saysOnce = false
      const open: OwedWait[] = []
      const pdf: string[] = []
      for (const id of workOrders) {
        const answer = await printLabelsOwed(api, { workOrderId: id, ...(line ? { workOrderSizeId: line.workOrderSizeId } : {}), ...(shipmentId ? { shipmentId } : {}) }, `${key}.${id}`)
        printed += answer.printed
        lost ||= answer.problem
        saysOnce ||= answer.saysOnce ?? false
        open.push(...answer.waits)
        pdf.push(...(answer.pdf ?? []))
      }
      const came = await labelsCame(api, pdf, { of: listed, name: line ? `${line.workOrder.number} ${sized(line.size)}` : [...new Set((read?.lines ?? []).filter((one) => workOrders.includes(one.workOrder.id) && !open.some((wait) => wait.workOrderSizeId === one.workOrderSizeId)).map((one) => one.workOrder.number))].join(', '), count: printed })
      setWaits(open)
      if (printed > 0 && came) toast(t(pdf.length > 0 ? 'said.pdf' : 'said.printed', { count: printed }), 'success')
      if (printed > 0 && saysOnce) toast(t('said.saysOnce'), 'warning')
      if (lost) setProblem('printer')
      await changed()
    })

  const say = (line: OwedLine, quantity: number, reason: string) =>
    act(`${line.workOrderSizeId}.elsewhere`, async (key) => {
      const note = await guard(t('sentence'), () => sayFromElsewhere(api, { workOrderSizeId: line.workOrderSizeId, ...(bundleId ? { bundleId } : {}), ...(shipmentId ? { shipmentId } : {}), quantity, reason }, key))
      setDraft(null)
      doneWithUndo({ message: t('said.elsewhere', { count: quantity }), undo: async (undoKey) => void (await takeBackElsewhere(api, note.id, undoKey)), onAnswer: () => void changed() })
      await changed()
    })

  const look = (line: OwedLine) =>
    act(`${line.workOrderSizeId}.look`, async (key) => {
      const { workOrderSizeId } = line
      const { quantity, at } = await sayLookedAt(api, { workOrderSizeId, ...(bundleId ? { bundleId } : {}), ...(shipmentId ? { shipmentId } : {}), quantity: line.toLook }, key)
      doneWithUndo({ message: t('looked', { count: quantity }), undo: async (undoKey) => void (await takeBackLookedAt(api, { workOrderSizeId, at }, undoKey)), onAnswer: () => void changed() })
      await changed()
    })

  const again = (line: OwedLine, body: { readonly quantity: number; readonly reason: string; readonly serialIds?: readonly string[] }) =>
    act(`${line.workOrderSizeId}.again`, async (key) => {
      const answer = await printNotGood(api, { workOrderSizeId: line.workOrderSizeId, ...(bundleId ? { bundleId } : {}), ...(shipmentId ? { shipmentId } : {}), ...body }, key)
      const came = await labelsCame(api, answer.pdf, { of: listed, name: `${line.workOrder.number} ${sized(line.size)}`, count: answer.printed })
      setDraft(null)
      setWaits(answer.waits)
      if (answer.printed > 0 && came) toast(t('said.again', { count: answer.printed }), 'success')
      if (answer.printed > 0 && answer.saysOnce) toast(t('said.saysOnce'), 'warning')
      if (answer.problem) setProblem('printer')
      await changed()
    })

  const onAction = (action: LabelsOwedAction) => {
    switch (action.type) {
      case 'look':
        return void look(action.line)
      case 'lookBack':
        return void act(`${action.line.workOrderSizeId}.lookBack`, async (key) => {
          await takeBackLookedAt(api, { workOrderSizeId: action.line.workOrderSizeId, at: action.at }, key)
          toast(t('said.lookedBack'), 'success')
          await changed()
        })
      case 'print':
        return void print(action.line.workOrderSizeId, [action.line.workOrder.id], action.line)
      case 'file':
        return void act('file', async () => void (await file?.again()))
      case 'printAll':
        return void print('all', printable(read?.lines ?? []).workOrders)
      case 'open':
        // One garment alone needs no choice: it is the one.
        return setDraft({ act: action.act, cellId: action.line.workOrderSizeId, quantity: String(action.act === 'notGood' ? action.line.toLook : saidOf(action.line)), serialIds: action.line.looks.length === 1 ? action.line.looks.map((look) => look.id) : [], reason: '' })
      case 'again':
        return void again(action.line, { quantity: action.quantity, reason: action.reason, ...(action.serialIds.length > 0 ? { serialIds: action.serialIds } : {}) })
      case 'draft':
        return setDraft(action.draft)
      case 'close':
        return setDraft(null)
      case 'say':
        return void say(action.line, action.quantity, action.reason)
      case 'takeBack':
        return void act(`${action.noteId}.back`, async (key) => {
          await takeBackElsewhere(api, action.noteId, key)
          toast(t('said.takenBack'), 'success')
          await changed()
        })
    }
  }
  if (!read) return null
  return <LabelsOwedView model={{ read, prefix, rights, busy, draft, waits, problem, file: file ? { came: file.came, name: file.name, count: file.count } : null, labelAct: (styleId) => <StandardLabelAct key={styleId} styleId={styleId} orderId={orderId ?? null} onMade={() => { setWaits([]); void changed() }} />, fibresAct: (line, why) => <WithoutFibres workOrderIds={[line.workOrder.id]} why={why} onSaid={() => { setWaits((now) => now.filter((one) => one.label !== 'NO_FIBRES')); void print(line.workOrderSizeId, [line.workOrder.id], line) }} /> }} onAction={onAction} />
}
