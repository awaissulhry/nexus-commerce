'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { photoAddress } from '../../plant/_shared/api'
import { isStepUpCancelled, useStepUp } from '../_shared/hooks'
import { problemTabsFor } from '../_tabs/ProblemTabs'
import { listSites, uploadPhoto } from '../ncr/api'
import * as calls from './api'
import type { ProblemDetail, ProblemList, Problem, Stopped, StoppedHold, Told } from './api'
import { EVENTS, NEW_PROBLEM, NO_DRAFT, NS, ownTab, problemOf, raiseHeld, type AnswerDraft, type NewProblem, type ProblemsAction, type ProblemsModel, type Show } from './model'
import { ProblemsView } from './view/ProblemsView'

/**
 * `/w/<company>/quality/ncr/decide`: what is wrong at the left, one answer at the right. `?tab=hold|done|floor` names the list, `?problem=<id>`
 * the problem that stands open, `?new=1` the window "New problem". "Rework & scrap" is its own page.
 */
export function ProblemsPage() {
  return (
    <WithMessages namespaces={[NS, 'quality', 'ds-words']}>
      <Container />
    </WithMessages>
  )
}

const LIVE_WAIT_MS = 1200

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const params = useSearchParams()
  const t = useT(NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const siteId = scope.siteId
  const prefix = companyPrefix(session.company?.code ?? '')
  const tabs = useMemo(() => problemTabsFor(session.permissions), [session.permissions])
  const tab = ownTab(params?.get('tab') ?? null, tabs)

  const [list, setList] = useState<ProblemList | null>(null)
  const [going, setGoing] = useState<readonly Problem[] | null>(null)
  const [stopped, setStopped] = useState<Stopped | null>(null)
  const [told, setTold] = useState<Told | null>(null)
  const [now, setNow] = useState(() => new Date().toISOString())
  const [problem, setProblem] = useState<string | null>(null)
  const [show, setShow] = useState<Show>('all')
  const [pickedId, setPickedId] = useState<string | null>(params?.get('problem') ?? null)
  const [detail, setDetail] = useState<ProblemDetail | null>(null)
  const [photos, setPhotos] = useState<readonly string[] | null>(null)
  const [draft, setDraft] = useState<AnswerDraft>(NO_DRAFT)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [awayToo, setAwayToo] = useState(false)
  const [raise, setRaise] = useState<NewProblem | null>(params?.get('new') === '1' ? NEW_PROBLEM : null)
  const [raiseBusy, setRaiseBusy] = useState(false)
  const [raiseProblem, setRaiseProblem] = useState<string | null>(null)
  const companyId = session.company?.id ?? null
  /** The plants a new problem may be at: read when the window opens and none is chosen at the top. */
  const [plants, setPlants] = useState<readonly { readonly id: string; readonly name: string }[] | null>(null)
  const asksPlant = raise !== null && siteId === null && plants === null
  useEffect(() => {
    if (asksPlant) listSites(api, companyId).then(setPlants, () => undefined)
  }, [api, asksPlant, companyId])
  /** One key for one press, kept while the same answer stands: pressed again after a stop, it goes on where it stopped. */
  const pressKey = useRef(newIdempotencyKey())

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        if (tab === 'hold') setStopped(await calls.readStopped(api, siteId, signal))
        else if (tab === 'floor') setTold(await calls.readTold(api, siteId, signal))
        else {
          const [first, work] = await Promise.all([calls.readProblems(api, siteId, tab === 'done' ? 'DONE' : 'TO_DECIDE', signal), tab === 'done' ? null : calls.readProblems(api, siteId, 'WORK', signal)])
          setList(first)
          setGoing(work?.problems ?? null)
        }
        setNow(new Date().toISOString())
        setProblem(null)
      } catch (error) {
        if (!signal?.aborted) setProblem(isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : 'problem.read')
      }
    },
    [api, siteId, tab],
  )
  useEffect(() => {
    const controller = new AbortController()
    setList(null)
    setGoing(null)
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const readOne = useCallback(
    async (id: string, signal?: AbortSignal) => {
      try {
        const answer = await calls.readProblem(api, id, signal)
        if (!signal?.aborted) setDetail(answer)
        return answer
      } catch (error) {
        if (!signal?.aborted) void toast(t(problemOf(error)), 'danger')
        return null
      }
    },
    [api, t, toast],
  )
  useEffect(() => {
    if (!pickedId) return
    const controller = new AbortController()
    setDetail(null)
    setPhotos(null)
    setDraft(NO_DRAFT)
    pressKey.current = newIdempotencyKey()
    void readOne(pickedId, controller.signal).then(async (answer) => {
      if (!answer || answer.problem.photos.length === 0) return
      const addresses = await Promise.all(answer.problem.photos.map((photo) => photoAddress(api, photo.fileId))).catch(() => [])
      if (!controller.signal.aborted) setPhotos(addresses)
    })
    return () => controller.abort()
  }, [api, pickedId, readOne])

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      void load()
    }, LIVE_WAIT_MS)
  }, [load])
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), [])
  useLiveBus({ onChange: (change) => ((EVENTS as readonly string[]).includes(change.type) ? soon() : undefined), onReconnect: soon })

  /** A press: the row waits, what went wrong is said, the lists are read again. */
  const during = async (id: string, work: () => Promise<void>) => {
    setBusyId(id)
    try {
      await work()
    } catch (error) {
      if (!isStepUpCancelled(error)) void toast(t(problemOf(error)), 'danger')
    } finally {
      setBusyId(null)
      await load()
      if (pickedId === id) await readOne(id)
    }
  }
  const refusal = (error: unknown) => t(problemOf(error))

  const said = (answer: calls.ProblemState, one: Problem) => {
    if (answer.state === 'WAITS_FOR_YES')
      return doneWithUndo({ message: t('said.WAITS_FOR_YES'), undo: async (key) => void (await calls.takeBackAnswer(api, one.id, key)), undone: t('said.TAKEN_BACK'), refusal, onAnswer: () => void load() })
    void toast(t(`said.${answer.state}`), 'success')
  }

  const answer = (close: boolean) => {
    if (!detail || !draft.answer) return
    const one = detail.problem
    const picked = draft
    void during(one.id, async () => {
      const key = pressKey.current
      const send = () => calls.answerProblem(api, one.id, { answer: picked.answer!, ...(picked.words.trim() ? { words: picked.words.trim() } : {}), ...(picked.answer !== 'AS_IS' && picked.stepId ? { stepId: picked.stepId } : {}), close }, key)
      const state = close ? await guard('stepUp.sentence.closeProblem', send) : await send()
      pressKey.current = newIdempotencyKey()
      setDraft(NO_DRAFT)
      said(state, one)
    })
  }

  const press = (which: Extract<ProblemsAction, { type: 'press' }>['press']) => {
    if (!detail) return
    const one = detail.problem
    void during(one.id, async () => {
      const key = newIdempotencyKey()
      if (which === 'yes' || which === 'carry') said(await calls.pressProblem(api, one.id, which, false, key), one)
      if (which === 'takeBack') said(await calls.takeBackAnswer(api, one.id, key), one)
      if (which === 'close') said(await guard('stepUp.sentence.closeProblem', () => calls.closeProblem(api, one.id, key)), one)
      if (which === 'mistake') {
        await calls.notAProblem(api, one.id, key)
        doneWithUndo({
          message: t('said.mistake'),
          undo: async (undoKey) => setPickedId((await calls.openAgain(api, one.id, undoKey)).problemId),
          undone: t('said.again'),
          refusal,
          onAnswer: () => void load(),
        })
      }
      if (which === 'again') {
        const fresh = await calls.openAgain(api, one.id, key)
        setPickedId(fresh.problemId)
        void toast(t('said.again'), 'success')
      }
    })
  }

  const letGo = (hold: StoppedHold) =>
    void during(hold.id, async () => {
      const { workOrder } = await calls.letGo(api, hold, t('hold.reason'), newIdempotencyKey())
      doneWithUndo({ message: t('said.letGo', { what: hold.what }), undo: async (key) => void (await calls.holdAgain(api, hold, workOrder.version, key)), undone: t('said.heldAgain', { what: hold.what }), refusal, onAnswer: () => void load() })
    })

  const send = async () => {
    if (!raise || raiseHeld(raise, siteId ? 0 : (plants?.length ?? 0))) return
    setRaiseBusy(true)
    setRaiseProblem(null)
    try {
      const list = siteId ? [] : (plants ?? (await listSites(api, companyId)))
      // Several plants, and the window could not ask yet: it asks now. One: it is there.
      if (!siteId && raise.siteId === null && !raise.code.trim() && list.length > 1) {
        setPlants(list)
        return setRaiseBusy(false)
      }
      const at = siteId ?? raise.siteId ?? list[0]?.id
      if (!at) return setRaiseProblem('problem.other')
      const { problemId } = await calls.raiseProblem(
        api,
        {
          siteId: at,
          title: raise.title.trim(),
          ...(raise.words.trim() ? { words: raise.words.trim() } : {}),
          ...(raise.code.trim() ? { code: raise.code.trim() } : {}),
          ...(raise.quantity.trim() ? { quantity: Number(raise.quantity.trim()) } : {}),
          critical: raise.critical,
          stop: raise.stop,
        },
        pressKey.current,
      )
      pressKey.current = newIdempotencyKey()
      const made = await calls.readProblem(api, problemId)
      let photoLost = false
      if (raise.photo) await uploadPhoto(api, { companyId: made.problem.companyId, siteId: made.problem.siteId, record: { type: 'Nonconformance', id: problemId } }, raise.photo, raise.photo.name).catch(() => (photoLost = true))
      setRaise(null)
      setPickedId(problemId)
      if (photoLost) void toast(t('raise.photoLost'), 'danger')
      else void toast(t(raise.stop ? 'said.raisedStopped' : 'said.raised'), 'success')
      await load()
    } catch (error) {
      setRaiseProblem(problemOf(error))
    } finally {
      setRaiseBusy(false)
    }
  }

  const onAction = (action: ProblemsAction) => {
    switch (action.type) {
      case 'pick':
        if (action.id === null) setDetail(null)
        return setPickedId(action.id)
      case 'show':
        return setShow(action.show)
      case 'draft':
        if (action.draft.answer !== draft.answer) pressKey.current = newIdempotencyKey()
        return setDraft(action.draft)
      case 'answer':
        return answer(action.close)
      case 'press':
        return press(action.press)
      case 'raise':
        if (!raise && action.draft) pressKey.current = newIdempotencyKey()
        setRaiseProblem(null)
        return setRaise(action.draft)
      case 'raiseSend':
        return void send()
      case 'letGo':
        return letGo(action.hold)
      case 'told':
        return void during(action.row.id, async () => {
          await calls.markTold(api, action.row.id, action.away, newIdempotencyKey())
          if (action.away) doneWithUndo({ message: t('said.putAway'), undo: async (key) => void (await calls.markTold(api, action.row.id, false, key)), undone: t('said.broughtBack'), refusal, onAnswer: () => void load() })
          else void toast(t('said.broughtBack'), 'success')
        })
      case 'listen': {
        // The window is opened by the press itself (a browser stops one opened later).
        const opened = window.open('', '_blank')
        return void photoAddress(api, action.row.voiceFileId!)
          .then((address) => (opened ? void (opened.location.href = address) : undefined))
          .catch(() => {
            opened?.close()
            void toast(t('problem.voice'), 'danger')
          })
      }
      case 'toProblem':
        return setRaise({ ...NEW_PROBLEM, title: (action.row.words ?? '').slice(0, 200) })
      case 'awayToo':
        return setAwayToo(action.on)
      case 'retry':
        return void load()
      case 'code':
        return void submitStepUp(action.code)
      case 'codeClose':
        return cancelStepUp()
    }
  }

  const model: ProblemsModel = {
    tab,
    tabs,
    prefix,
    now,
    list,
    going,
    show,
    detail,
    photos,
    pickedId,
    draft,
    stopped,
    told,
    awayToo,
    problem,
    busyId,
    raise,
    raisePlants: siteId ? [] : (plants ?? []),
    raiseBusy,
    raiseProblem,
    mayStop: session.permissions.includes('quality.holds.place'),
    mayRaise: session.permissions.includes('quality.ncr.raise'),
    stepUp,
  }
  return <ProblemsView model={model} onAction={onAction} />
}
