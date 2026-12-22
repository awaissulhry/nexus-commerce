'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import type { RepairAct } from '@nexus/factory-domain/plant/repairs/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { listMachines, listSymptoms, photoAddress, reportProblem, uploadRequestPhoto } from '../_shared/api'
import { isStepUpCancelled, useStepUp } from '../_shared/hooks'
import { labelOf } from '../_shared/model'
import { MachineTabsOver, tabsFor } from '../_tabs/MachineTabs'
import { RequestsPage } from '../requests/RequestsPage'
import { closeRepair, go, notGoing, openAgain, partHere, readRepairs, waits, worksAgain, type Repair, type Repairs } from './api'
import { asksQueue, asksWhich, EVENTS, machineName, NS, problemOf } from './model'
import { useOrderPart } from './order-part'
import type { MachineChoice, RepairDialog, RepairsAction, RepairsModel } from './view/model'
import { RepairsView } from './view/RepairsView'

/**
 * `/w/<company>/plant/requests`: without a question it opens the repairs, one row for one broken machine; with one of the old queue's
 * questions (a view, a filter, one report) the queue that answers it, so every link and bookmark still opens what it always did.
 */
export function RepairsPage() {
  const params = useSearchParams()
  if (!asksQueue(params)) {
    return (
      <WithMessages namespaces={[NS, 'plant', 'purchasing', 'ds-words']}>
        <Container />
      </WithMessages>
    )
  }
  return (
    <>
      <MachineTabsOver on="repairs" />
      <RequestsPage />
    </>
  )
}

const LIVE_WAIT_MS = 1200

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const t = useT(NS)
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const siteId = scope.siteId
  const prefix = companyPrefix(session.company?.code ?? '')

  const [all, setAll] = useState<Repairs | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<RepairDialog | null>(null)
  const [dialogBusy, setDialogBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  /** One key for one press of the window's button, kept while the same window stands: sent twice, it is done once. */
  const pressKey = useRef(newIdempotencyKey())

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setAll(await readRepairs(api, siteId, signal))
        setProblem(null)
      } catch (error) {
        if (!signal?.aborted) setProblem(isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : 'problem.read')
      }
    },
    [api, siteId],
  )
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      void load()
    }, LIVE_WAIT_MS)
  }, [load])
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), [])
  useLiveBus({ onChange: (change) => ((EVENTS as readonly string[]).includes(change.type) ? soon() : undefined), onReconnect: soon })

  const open = useCallback((next: RepairDialog | null) => {
    pressKey.current = newIdempotencyKey()
    setDialogProblem(null)
    setDialog(next)
  }, [])
  const say = useCallback((words: string, tone: 'success' | 'danger' = 'success') => void toast(words, { tone }), [toast])
  const wrongOf = useCallback((repair: Repair) => (repair.symptom ? labelOf(repair.symptom, locale) : (repair.words ?? '')), [locale])

  // ---- the part ----
  const order = useOrderPart({
    api,
    prefix,
    permissions: session.permissions,
    reasonOf: (repair) => t('order.reason', { machine: machineName(repair), wrong: wrongOf(repair) }),
    onAsked: async (repair, asked) => {
      try {
        // The repair waits for it (one that waits already keeps waiting), and names the request to buy.
        await waits(api, repair.id, { part: asked.words, partRequestId: asked.id }, newIdempotencyKey())
        say(t('said.ordered', { part: asked.words, machine: machineName(repair) }))
      } catch {
        say(t('said.orderedOnly', { part: asked.words }), 'danger')
      }
      await load()
    },
  })

  // ---- a press without a window ----
  const goes = useCallback(
    async (repair: Repair, machineId: string | null, key: string) => {
      const answer = await go(api, repair.id, machineId, key)
      doneWithUndo({
        message: repair.machine ? t('said.go', { machine: machineName(repair) }) : t('said.goNone'),
        undo: async (undoKey) => void (await notGoing(api, answer.repairId, undoKey)),
        undone: t('said.notGoing'),
        refusal: (error) => t(problemOf(error)),
        onAnswer: () => void load(),
      })
    },
    [api, doneWithUndo, load, t],
  )

  const plain = useCallback(
    async (repair: Repair, act: RepairAct) => {
      const key = newIdempotencyKey()
      setBusyId(repair.id)
      try {
        if (act === 'GO') await goes(repair, repair.machinesThere.length === 1 ? repair.machinesThere[0]!.id : null, key)
        if (act === 'NOT_GOING') {
          await notGoing(api, repair.id, key)
          say(t('said.notGoing'))
        }
        if (act === 'PART_HERE') {
          await partHere(api, repair.id, key)
          say(t('said.partHere', { machine: machineName(repair) }))
        }
        if (act === 'OPEN_AGAIN') {
          await openAgain(api, repair.id, key)
          say(t('said.openAgain'))
        }
        if (act === 'CLOSE' && repair.job) {
          await closeRepair(api, repair.job, key)
          doneWithUndo({ message: t('said.close'), undo: async (undoKey) => void (await openAgain(api, repair.id, undoKey)), undone: t('said.openAgain'), refusal: (error) => t(problemOf(error)), onAnswer: () => void load() })
        }
      } catch (error) {
        if (act === 'GO' && asksWhich(error)) open({ kind: 'which', repair, query: '', found: null, machineId: null })
        else say(t(problemOf(error)), 'danger')
      } finally {
        setBusyId(null)
        await load()
      }
    },
    [api, doneWithUndo, goes, load, open, say, t],
  )

  // ---- the windows ----
  const find = useCallback(
    async (query: string) => {
      if (!dialog || (dialog.kind !== 'which' && dialog.kind !== 'report')) return
      const at = dialog.kind === 'which' ? dialog.repair.siteId : siteId
      try {
        const page = await listMachines(api, { q: query.trim() || undefined, siteId: at ?? undefined, limit: 8 } as Parameters<typeof listMachines>[1])
        const found: readonly MachineChoice[] = page.machines.filter((machine) => machine.status !== 'RETIRED')
        setDialog((current) => (current && (current.kind === 'which' || current.kind === 'report') && current.query === query ? { ...current, found } : current))
      } catch {
        setDialog((current) => (current && (current.kind === 'which' || current.kind === 'report') ? { ...current, found: [] } : current))
      }
    },
    [api, dialog, siteId],
  )
  const classId = dialog?.kind === 'report' ? (dialog.machine?.class.id ?? null) : null
  useEffect(() => {
    if (!classId) return
    const controller = new AbortController()
    const put = (symptoms: Awaited<ReturnType<typeof listSymptoms>>) => setDialog((current) => (current?.kind === 'report' && current.machine?.class.id === classId ? { ...current, symptoms: symptoms.filter((one) => one.active) } : current))
    listSymptoms(api, classId, controller.signal)
      .then(put)
      .catch(() => (controller.signal.aborted ? undefined : put([])))
    return () => controller.abort()
  }, [api, classId])

  const photos = useCallback(
    async (repair: Repair) => {
      open({ kind: 'photos', repair, addresses: null })
      try {
        const addresses = await Promise.all(repair.photos.map((photo) => photoAddress(api, photo.fileId)))
        setDialog((current) => (current?.kind === 'photos' && current.repair.id === repair.id ? { ...current, addresses } : current))
      } catch {
        setDialog((current) => (current?.kind === 'photos' ? { ...current, addresses: [] } : current))
        setDialogProblem('problem.photo')
      }
    },
    [api, open],
  )

  const send = async () => {
    if (!dialog || dialog.kind === 'photos') return
    const key = pressKey.current
    setDialogBusy(true)
    setDialogProblem(null)
    try {
      if (dialog.kind === 'works') {
        const { repair } = dialog
        const body = { found: dialog.found, ...(dialog.done.trim() ? { done: dialog.done.trim() } : {}), ...(repair.notSafe ? { checked: dialog.checked.trim() } : {}) }
        const answer = repair.notSafe ? await guard('stepUp.sentence.signSafe', () => worksAgain(api, repair.id, body, key)) : await worksAgain(api, repair.id, body, key)
        open(null)
        doneWithUndo({ message: t('said.works', { machine: machineName(repair) }), undo: async (undoKey) => void (await openAgain(api, answer.repairId, undoKey)), undone: t('said.openAgain'), refusal: (error) => t(problemOf(error)), onAnswer: () => void load() })
      }
      if (dialog.kind === 'wait') {
        await waits(api, dialog.repair.id, { part: dialog.part.trim() }, key)
        open(null)
        say(t('said.wait', { machine: machineName(dialog.repair), part: dialog.part.trim() }))
      }
      if (dialog.kind === 'which') {
        await goes(dialog.repair, dialog.machineId, key)
        open(null)
      }
      if (dialog.kind === 'report') {
        const { machine, symptomId, words, bad, photo } = dialog
        const answer = await reportProblem(api, { machineId: machine!.id, symptomId: symptomId ?? undefined, description: words.trim() || undefined, unsafe: bad === 'UNSAFE', down: bad === 'STANDS' } as Parameters<typeof reportProblem>[1], key)
        let photoLost = false
        if (photo) await uploadRequestPhoto(api, { id: answer.request.id, companyId: answer.request.companyId }, photo, photo.name).catch(() => (photoLost = true))
        open(null)
        say(t(photoLost ? 'report.photoFailed' : 'said.reported'), photoLost ? 'danger' : 'success')
      }
      await load()
    } catch (error) {
      if (!isStepUpCancelled(error)) setDialogProblem(problemOf(error))
    } finally {
      setDialogBusy(false)
    }
  }

  const onAction = (action: RepairsAction) => {
    switch (action.type) {
      case 'act':
        if (action.act === 'WORKS') return open({ kind: 'works', repair: action.repair, found: 'REPAIRED', done: '', checked: '' })
        if (action.act === 'WAIT') return open({ kind: 'wait', repair: action.repair, part: '' })
        if (action.act === 'ORDER') return order.open(action.repair)
        return void plain(action.repair, action.act)
      case 'report':
        return open({ kind: 'report', query: '', found: null, machine: null, symptoms: null, symptomId: null, words: '', bad: 'RUNS', photo: null })
      case 'photos':
        return void photos(action.repair)
      case 'dialog':
        return setDialog(action.dialog)
      case 'find':
        return void find(action.query)
      case 'send':
        return void send()
      case 'close':
        return open(null)
      case 'retry':
        return void load()
      case 'code':
        return void submitStepUp(action.code)
      case 'codeClose':
        return cancelStepUp()
    }
  }

  const model: RepairsModel = useMemo(
    () => ({ all, problem, prefix, tabs: tabsFor(session.permissions), busyId, dialog, dialogBusy, dialogProblem, stepUp, rules: session.permissions.includes('plant.settings.manage') }),
    [all, busyId, dialog, dialogBusy, dialogProblem, prefix, problem, session.permissions, stepUp],
  )
  return (
    <>
      <RepairsView model={model} onAction={onAction} />
      {order.element}
    </>
  )
}
