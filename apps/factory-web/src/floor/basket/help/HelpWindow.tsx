'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { useDepartments } from '../../../lib/department/use-departments'
import { useDataLanguage } from '../../../lib/floor-words/data-words'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { readHelpStation, type CallType } from '../../tasks/help/api'
import { CALL_ANSWER, callWords, closePayload } from '../../tasks/help/model'
import { keepHelp, keptHelp } from '../../tasks/help/kept'
import { helpOffer } from '../../tasks/help/six'
import { hurtWaiting, pressHurt } from '../../tasks/help/hurt'
import { queuedCalls } from '../../tasks/help/model'
import { TASK_ROUTES } from '../../tasks/routes'
import type { TaskOutcome } from '../../tasks/shared/task-api'
import { queuedView } from '../../tasks/shared/queued'
import { pickDepartment, raiseCall, raisePayload, readCallTypes, uploadCallFile, type CallTypes, type HelpGroup, type HelpRead } from './api'
import { measureVoice } from './media'
import { isAskCode, isProblemCode, mediaName, pickOutcome, PROBLEM_CODES, raiseOutcome, tilesOf, VOICE_ASK, WINDOW_ASK_CODES, type AskTo } from './model'
import { HelpWindowView, type WindowAction, type WindowStep } from './view/HelpWindowView'
import { AskedLine } from './view/AskedLine'
import { ToldCard } from './view/ToldCard'
import type { HeardWords } from '../../calls/heard'
import { ToldLine } from './view/ToldLine'

/**
 * owb-fl8 step 1 + 2 — the container of the Problem window and the Ask window: reads the site's types of the group when it opens,
 * offers the department pick only after a call that could hang on no station (never before one), tells the call with ONE tap online first (else saved on this
 * phone, the same action under the same id: `andon.call.send`), and after "Something else (voice)" puts the voice note on the new
 * call. A told call closes the window: the red card (or the ask card) on the basket is the answer, once the basket is read again.
 * owr-s5-19 step 11 (look row W-19 (2); P/app.js:220 fask): a told ASK closes the window and the short floating line says "Asked. You see
 * here when it is done." (view/AskedLine).
 * owr-s5-20 step 5 (look rows W-83 (3), S5-15 (4); P/app.js:196, P/fplus.js:252): a told PROBLEM closes the window and the short floating
 * line says "The team leader and the office are told." — "The office is told." for a team leader (view/ToldLine). A problem saved on
 * the phone (no network) keeps today's window with its ticks, as an ask does.
 */

export interface HelpWindowProps {
  readonly group: HelpGroup
  readonly open: boolean
  readonly onClose: () => void
  readonly read: HelpRead
  /** Read the basket again (a call was told or the department picked). */
  readonly onChanged?: () => void
  /** The Ask window: whom it asks first (Ask your team leader opens it on the team leader); the Designer by default. */
  readonly to?: AskTo
}

/** The kept types per group for this visit: a window that opens again draws at once, and offline too. */
const KEPT: Partial<Record<HelpGroup, CallTypes>> = {}
/** The site's calls with their names, for "What is wrong?". */
let NAMED: readonly CallType[] = []

/** The names as this window lists them. */
const namedTypes = (): CallTypes => ({ types: NAMED.map(({ id, code }) => ({ id, code })), none: null })

/** The basket's size, when its read says it (a card of one size). */
const sizeOf = (read: HelpRead): string | null => (read.basket as { readonly words?: { readonly size?: string | null } }).words?.size ?? null

export function HelpWindow({ group, open, onClose, read, onChanged, to }: HelpWindowProps) {
  const { api, queue, queueSnapshot, online, sessionEnded, me, floorLocale } = useFloor()
  const deviceId = me?.device.id ?? null
  const router = useFloorRouter()
  const language = useDataLanguage()
  const feedback = useConfirmFeedback()
  // owr-s5-39 step 3 (look S5-8): the department step names the departments in the floor's own language (Urdu: their nameI18n.ur)
  const { departments } = useDepartments(api, { locale: floorLocale })
  const [types, setTypes] = useState<CallTypes | null>(KEPT[group] ?? null)
  const [step, setStep] = useState<WindowStep>({ kind: 'loading' })
  const [savedId, setSavedId] = useState<string | null>(null)
  const [whom, setWhom] = useState<AskTo>(to ?? 'DESIGNER')
  // owr-s5-19 step 11: when this window's ask went (the floating line's moment); null: none.
  const [askedAt, setAskedAt] = useState<number | null>(null)
  // owr-s5-20 step 5: when this window's problem went (its floating line's moment); null: none. A team leader reads "The office is told."
  const [toldAt, setToldAt] = useState<number | null>(null)
  const leader = me?.permissions.includes('floor.lead') ?? false
  const voiceOpenedAt = useRef(0)
  // owr-s5-15: the window's five; the locked basket's one-tap ask is never a tile (it is sent from the lock, one tap).
  const codes: readonly string[] = group === 'ASK' ? WINDOW_ASK_CODES : PROBLEM_CODES
  /** The saved call the basket was read again for (once per call, whatever the host's onChanged is). */
  const reReadFor = useRef<string | null>(null)

  const readAllCalls = useCallback(async (): Promise<TaskOutcome<CallTypes>> => {
    const answer = await readHelpStation(api)
    if (!answer.ok) return answer
    keepHelp(deviceId, answer.value, new Date())
    NAMED = answer.value.tiles.map((tile) => tile.type)
    return { ok: true, value: namedTypes() }
  }, [api, deviceId])

  const loadTypes = useCallback(async () => {
    const answer = group === 'ALL' ? await readAllCalls() : await readCallTypes(api, group)
    if (answer.ok) {
      KEPT[group] = answer.value
      setTypes(answer.value)
      return
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    if (!KEPT[group]) setStep({ kind: 'problem', problem: answer.problem })
  }, [api, group, readAllCalls, sessionEnded])

  // On opening: the tiles, as soon as the types are there. No question before a call: the basket says where it is.
  useEffect(() => {
    if (!open) return
    setSavedId(null)
    calledId.current = null
    // The calls this device kept (tasks/help/kept.ts): the pictures stand at once, with no network and before any answer.
    if (group === 'ALL' && !KEPT.ALL) {
      const kept = keptHelp(deviceId)
      if (kept) {
        NAMED = kept.value.tiles.map((tile) => tile.type)
        KEPT.ALL = namedTypes()
        setTypes(KEPT.ALL)
      }
    }
    setWhom(to ?? 'DESIGNER')
    setStep({ kind: KEPT[group] ? 'tiles' : 'loading' })
    void loadTypes()
  }, [open]) // only when the window opens

  useEffect(() => {
    if (types && step.kind === 'loading') setStep({ kind: 'tiles' })
  }, [types, step.kind])

  // Opened with no network on a phone that keeps no pictures yet: they come by themselves when the network does, under the call for a person hurt.
  useEffect(() => {
    if (!open || !online || types || step.kind !== 'problem' || savedId) return
    setStep({ kind: 'loading' })
    void loadTypes()
  }, [online]) // only when the network comes back

  // A saved call's ticks (saved on this phone → recorded by the office).
  useEffect(() => {
    if (!savedId) return
    const view = queuedView(queueSnapshot, savedId)
    if (!view) return
    setStep((now) => (now.kind === 'saved' && now.ticks !== view.ticks ? { ...now, ticks: view.ticks } : now))
    if (view.ticks !== 'recorded' || reReadFor.current === savedId) return
    reReadFor.current = savedId
    onChanged?.()
  }, [queueSnapshot, savedId, onChanged])

  const close = () => {
    setStep({ kind: 'loading' })
    onClose()
  }

  const pick = async (departmentId: string, stationId?: string) => {
    setStep((now) => (now.kind === 'department' || now.kind === 'station' ? { ...now, busy: true, problem: null } : now))
    const answer = await pickDepartment(api, departmentId, stationId)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setStep((now) => (now.kind === 'department' || now.kind === 'station' ? { ...now, busy: false, problem: answer.problem } : { kind: 'department', problem: answer.problem }))
    }
    const outcome = pickOutcome(answer.value)
    if (outcome.kind === 'choose') return setStep({ kind: 'station', departmentId, stations: outcome.stations })
    if (outcome.kind === 'none') return setStep({ kind: 'noStation' })
    feedback('success')
    onChanged?.()
    setStep({ kind: types ? 'tiles' : 'loading' })
  }

  /** The call that went out before its words are said ("Other: say it"): the voice note goes to it. */
  const calledId = useRef<string | null>(null)

  const raise = async (code: string, typeId: string, voice?: { readonly blob: Blob; readonly seconds?: number; readonly photo?: boolean }, thenSay = false) => {
    setStep({ kind: 'sending' })
    // owr-s5-15 (W-19 (2)): an ask goes to the one picked in the window (kept on the call); a problem names nobody.
    // owr-s5-24 step 7 (look F6 (2)): My record names the basket and the problem's kind (the device's own note, never sent).
    // owr-s5-f2 (FLOOR finish audit row 4): an ask also notes whom it asked ("Ask to the designer"), on this device only.
    const result = await raiseCall(api, queue, online, raisePayload(typeId, read, group === 'ASK' ? whom : undefined), { code: read.basket.code, typeCode: code, ...(group === 'ASK' ? { askTo: whom } : {}) })
    const outcome = raiseOutcome(result)
    switch (outcome.kind) {
      case 'told': {
        if (voice) {
          const sent = await uploadCallFile(api, outcome.callId, voice.blob, mediaName(read.basket.code, voice.photo ? 'photo' : 'voice', new Date(), voice.blob.type), voice.seconds)
          if (!sent.ok) {
            feedback('error')
            onChanged?.()
            return setStep({ kind: 'problem', problem: sent.problem, afterVoice: true })
          }
        }
        feedback('success')
        // An ask and a problem have their card on the basket; every other call says here that it is out, with the way back.
        if (group === 'ALL' && !isProblemCode(code) && !isAskCode(code)) setTold({ callId: outcome.callId, name: nameOf(code), heard: outcome.heard ?? null })
        if (group === 'ASK' || (group === 'ALL' && isAskCode(code))) setAskedAt(Date.now())
        if (group === 'PROBLEM' || (group === 'ALL' && isProblemCode(code))) setToldAt(Date.now())
        onChanged?.()
        if (!thenSay) return close()
        calledId.current = outcome.callId
        voiceOpenedAt.current = Date.now()
        return setStep({ kind: 'voice', typeId, code, media: 'AUDIO' })
      }
      case 'already':
        feedback('success')
        return setStep({ kind: 'already', basketCode: outcome.basketCode })
      case 'department':
        return setStep({ kind: 'department' })
      case 'saved':
        feedback('success')
        setSavedId(outcome.clientEventId)
        return setStep({ kind: 'saved', code, ticks: 'saved', voiceLost: Boolean(voice), online })
      case 'problem':
        if (outcome.problem.kind === 'signedOut') return void sessionEnded()
        feedback('error')
        return setStep({ kind: 'problem', problem: outcome.problem })
    }
  }

  /** A call that has no card on the basket went out: its words, and "By mistake" (null: none, or taken back). */
  const [told, setTold] = useState<{ readonly callId: string; readonly name: string; readonly heard: HeardWords | null } | null>(null)
  /** The words of a call that is out already. */
  const say = async (callId: string, blob: Blob) => {
    const seconds = await measureVoice(blob, voiceOpenedAt.current)
    setStep({ kind: 'sending' })
    const sent = await uploadCallFile(api, callId, blob, mediaName(read.basket.code, 'voice', new Date(), blob.type), seconds)
    onChanged?.()
    if (sent.ok) {
      feedback('success')
      return close()
    }
    feedback('error')
    setStep({ kind: 'problem', problem: sent.problem, afterVoice: true })
  }
  const nameOf = (code: string): string => {
    const type = NAMED.find((entry) => entry.code === code)
    return type ? callWords(type, language) : code
  }
  const takeBack = async () => {
    if (!told) return
    try {
      await queue.enqueue(CALL_ANSWER, closePayload({ id: told.callId }, 'CANCELLED'))
      feedback('success')
      setTold(null)
      onChanged?.()
    } catch {
      feedback('error')
    }
  }

  const voiceTypeId = useRef<string | null>(null)
  /** What the recorded note or photo goes with: its code and whether it is a photo (Photo · Voice of the Problem window). */
  const mediaOf = useRef<{ readonly code: string; readonly photo: boolean }>({ code: VOICE_ASK, photo: false })

  const onAction = (action: WindowAction): void => {
    switch (action.type) {
      case 'department':
        return void pick(action.id)
      case 'station':
        return step.kind === 'station' ? void pick(step.departmentId, action.id) : undefined
      case 'tile':
        if (action.code === VOICE_ASK) {
          voiceTypeId.current = action.typeId
          mediaOf.current = { code: VOICE_ASK, photo: false }
          voiceOpenedAt.current = Date.now()
          return setStep({ kind: 'voice', typeId: action.typeId, code: VOICE_ASK, media: 'AUDIO' })
        }
        return void raise(action.code, action.typeId)
      case 'hurt':
        // The call goes out with this press, also over a basket: it is about a person, not about the basket.
        return void pressHurt({ api, queue, waiting: hurtWaiting(queuedCalls(queueSnapshot.items), me?.worker.id ?? null, null) }).then((pressed) => {
          feedback(pressed.kind === 'failed' ? 'error' : 'success')
          close()
          router.push(TASK_ROUTES.incident)
        })
      case 'danger':
        close()
        return router.push(TASK_ROUTES.incident)
      case 'picture': {
        const type = action.tile.type
        if (!type) return
        // "Other: say it": the call goes out with this press, then the words are said to it (with no network it goes alone).
        calledId.current = null
        return void raise(type.code, type.id, undefined, type.code === VOICE_ASK && online)
      }
      case 'media':
        calledId.current = null
        voiceTypeId.current = action.typeId
        mediaOf.current = { code: action.code, photo: action.media === 'PHOTO' }
        voiceOpenedAt.current = Date.now()
        return setStep({ kind: 'voice', typeId: action.typeId, code: action.code, media: action.media })
      case 'whom':
        return setWhom(action.to)
      case 'voice': {
        if (calledId.current) return void say(calledId.current, action.blob)
        const typeId = voiceTypeId.current
        if (!typeId) return
        const media = mediaOf.current
        if (media.photo) return void raise(media.code, typeId, { blob: action.blob, photo: true })
        return void measureVoice(action.blob, voiceOpenedAt.current).then((seconds) => raise(media.code, typeId, { blob: action.blob, seconds }))
      }
      case 'again':
        if (!types) void loadTypes()
        return setStep({ kind: types ? 'tiles' : 'loading' })
      case 'close':
        return close()
    }
  }

  return (
    <>
      <HelpWindowView
        model={{
          group,
          open,
          step,
          basket: { code: read.basket.code, picture: read.picture?.src ?? null },
          tiles: tilesOf(types?.types ?? [], codes),
          none: types?.none ?? null,
          departments,
          online,
          unreachable: queueSnapshot.problem === 'unavailable',
          whom: group === 'ASK' ? whom : null,
          ...(group === 'ALL'
            ? {
                all: {
                  offer: helpOffer(NAMED, { onBasket: true }),
                  names: Object.fromEntries(NAMED.map((type) => [type.code, callWords(type, language)])),
                  open: [read.flags.problem, read.flags.ask].flatMap((flag) => (flag && flag.state !== 'SOLVED' && flag.state !== 'CANCELLED' ? [flag.typeCode] : [])),
                  size: sizeOf(read),
                },
              }
            : {}),
        }}
        onAction={onAction}
      />
      {group === 'ASK' ? <AskedLine at={askedAt} /> : null}
      {group === 'PROBLEM' ? <ToldLine at={toldAt} leader={leader} /> : null}
      {group === 'ALL' ? (
        <>
          <AskedLine at={askedAt} />
          <ToldLine at={toldAt} leader={leader} />
          {told ? <ToldCard name={told.name} heard={told.heard} onMistake={() => void takeBack()} onClose={() => setTold(null)} /> : null}
        </>
      ) : null}
    </>
  )
}
