'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { AlarmWindow } from '../alarm/AlarmWindow'
import { useAlarmTile } from '../alarm/use-alarm'
import { departmentOfAnswer } from '../../lib/department/model'
import { useDepartments } from '../../lib/department/use-departments'
import { newIdempotencyKey } from '../../lib/api/client'
import { FLOOR_LOCALE_NAMES } from '../../lib/i18n/locales'
import { useT } from '../../lib/i18n/provider'
import { phoneJobsOf, tabletMeJobsOf } from '../basket/home/home-kit'
import { mediaName } from '../basket/help/model'
import { BASKET_NS } from '../basket/parts'
import { measureVoice } from '../basket/help/media'
import { problemWords } from '../basket/help/view/HelpWindowView'
import { headDepartmentOf, usePhoneHead } from '../frame/phone-head'
import { FloorFrameView } from '../frame/view/FloorFrameView'
import { useFloor, useFloorRouter } from '../FloorApp'
import { floorTime } from '../format'
import { useFloorKeys } from '../keys'
import { queuedView } from '../tasks/shared/queued'
import { TASK_ROUTES, taskOfTile } from '../tasks/routes'
import { keptDayOf, keptProfileOf, postSuggestion, sendNamedSuggestion, uploadSuggestionVoice, wantMyDay, wantProfile, type FloorProfile, type MyDayCounts } from './api'
import { mayQueueSuggestion, meJobsOf, NEW_SUGGESTION, roleOf, suggestionHeld, suggestionPayload, type SuggestionDraft } from './model'
import { myRecordOf, recordNamedNow } from './record'
import { useSentLog } from './sent-log'
import { setFloorSetting, useFloorDeviceSettings } from './settings'
import { MeView, type MeAction } from './view/MeView'
import { TellOfficeWindow, type TellAction, type TellStep } from './view/TellOfficeWindow'

/**
 * owb-fl8 step 4 — the live Floor › Me (`/floor/me`): reads GET /floor/me/profile once on opening (and when the network is back),
 * the language through the frame's own switch (the person's language for this session), Large words and Sound on this phone only,
 * My day (its own page, behind the PIN), My record (owr-s5-4 F6: the last 12 actions on this phone, one tick here, two at the office;
 * a row opens nothing), Change person (sign
 * out: the next person signs in), and Tell the office (named: online first, else kept on the phone; without the name: online only).
 * owb-fl-lm1 (look match): the language is the frame's (one tap: the other language, or the language window), this phone's department
 * comes from the head, and the phone's own jobs stand here — the home's "Other jobs" went (owb-fl-lm6: not Clock in & out: the
 * prototype's Me has none, a tablet keeps it; owb-fl-safety: Call for help and Report an incident stand here, safety first).
 * owb-fl-lm8 (look row 14): My day's tiles carry today's numbers (GET /floor/me/day: counts only, no money, no PIN).
 */

export function FloorMe() {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const t = useT('floor-help2')
  const tb = useT(BASKET_NS)
  const { frame, onFrame } = store.frame('tile.me', { showHome: true })
  // owb-fl7: the floor's own language (Urdu where offered): the department names and the language buttons.
  const { api, me, online, floorLocale: locale, queue, queueSnapshot, sessionEnded } = store
  const settings = useFloorDeviceSettings()
  const [stay, setStay] = useState<{ readonly busy: boolean; readonly failed: boolean }>({ busy: false, failed: false })
  // owr-s5-20 step 14: the actions this phone sent at once, kept on this device for My record.
  const sent = useSentLog()
  const person = me?.worker.id ?? null
  const head = usePhoneHead(person)
  const [profile, setProfile] = useState<FloorProfile | null>(() => keptProfileOf(person))
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>(() => (keptProfileOf(person) ? 'ready' : 'loading'))
  const [tellOpen, setTellOpen] = useState(false)
  // Does this phone ring when somebody needs help: read when Me opens, and again when its window closes.
  const [alarmOpen, setAlarmOpen] = useState(false)
  const alarm = useAlarmTile(me?.device.mode === 'PHONE' && online && !alarmOpen)
  const [draft, setDraft] = useState<SuggestionDraft>(NEW_SUGGESTION)
  const [tell, setTell] = useState<TellStep>({ kind: 'draft' })
  const [keptId, setKeptId] = useState<string | null>(null)
  const [voiceOpenedAt, setVoiceOpenedAt] = useState(0)
  // owb-fl-lm8 (look row 14): My day's three numbers (counts only, no money, no PIN), read when Me opens and when the network is back.
  // owr-s5-19 step 5 (W-84 (2)): Me starts from the numbers last read for this person on this phone, so they stand with no network.
  const [day, setDay] = useState<MyDayCounts | null>(() => keptDayOf(person))

  const read = useCallback(async () => {
    if (!person) return
    const answer = await wantProfile(api, person)
    if (answer.ok) {
      setProfile(answer.value)
      return setState('ready')
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setState(keptProfileOf(person) ? 'ready' : 'failed')
  }, [api, sessionEnded, person])

  useEffect(() => {
    if (me) void read()
  }, [me, online, read])

  useEffect(() => {
    if (!me || !person || !online) return
    let live = true
    void wantMyDay(api, person).then((answer) => {
      if (live && answer.ok) setDay(answer.value.counts)
    })
    return () => {
      live = false
    }
  }, [api, me, person, online])

  // A named suggestion kept on the phone: its ticks.
  useEffect(() => {
    if (!keptId) return
    const view = queuedView(queueSnapshot, keptId)
    if (view) setTell((now) => (now.kind === 'sent' && now.ticks !== view.ticks ? { ...now, ticks: view.ticks } : now))
  }, [queueSnapshot, keptId])

  const departments = useMemo(() => (profile?.departments ?? []).map((row) => departmentOfAnswer(row, locale)), [profile, locale])
  // owr-s5-39 step 8 (look S5-8): the factory's departments in the floor's own language — My record names a kept department NOW by its id
  const { departments: factory } = useDepartments(api, { locale })

  const closeTell = () => {
    if (tell.kind === 'draft' && tell.busy) return
    setTellOpen(false)
    setTell({ kind: 'draft' })
    setDraft(NEW_SUGGESTION)
    setKeptId(null)
  }

  const sendTell = async (withName: boolean) => {
    if (tell.kind !== 'draft' || tell.busy || suggestionHeld(draft, online, withName)) return
    setTell({ kind: 'draft', busy: true, failed: null })
    let voiceFileId: string | null = null
    if (draft.voice) {
      const up = await uploadSuggestionVoice(api, draft.voice.blob, mediaName('suggestion', 'voice', new Date(), draft.voice.blob.type), draft.voice.seconds)
      if (!up.ok) {
        if (up.problem.kind === 'signedOut') return void sessionEnded()
        feedback('error')
        return setTell({ kind: 'draft', failed: problemWords(t, up.problem, tb) })
      }
      voiceFileId = up.value.fileId
    }
    const payload = suggestionPayload(draft, withName, voiceFileId)
    if (mayQueueSuggestion(withName)) {
      const result = await sendNamedSuggestion(api, queue, online, payload)
      if (result.kept) {
        feedback('success')
        setKeptId(result.kept.clientEventId)
        return setTell({ kind: 'sent', ticks: 'saved' })
      }
      if (!result.answer.ok) {
        if (result.answer.problem.kind === 'signedOut') return void sessionEnded()
        feedback('error')
        return setTell({ kind: 'draft', failed: problemWords(t, result.answer.problem, tb) })
      }
    } else {
      // Without the name: one try, online only; it never waits on the phone (the queue keeps who and which phone).
      const answer = await postSuggestion(api, payload, newIdempotencyKey())
      if (!answer.ok) {
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        feedback('error')
        return setTell({ kind: 'draft', failed: answer.problem.kind === 'offline' ? t('tell.held.anonOffline') : problemWords(t, answer.problem, tb) })
      }
    }
    feedback('success')
    setDraft(NEW_SUGGESTION)
    setTell({ kind: 'sent', ticks: null })
  }

  const onTell = (action: TellAction) => {
    switch (action.type) {
      case 'kind':
        return setDraft((now) => ({ ...now, kind: action.kind }))
      case 'words':
        return setDraft((now) => ({ ...now, words: action.text }))
      case 'record':
        if (!online) return
        setVoiceOpenedAt(Date.now())
        return setTell({ kind: 'draft', recording: true })
      case 'voice':
        return void measureVoice(action.blob, voiceOpenedAt).then((seconds) => {
          setDraft((now) => ({ ...now, voice: { blob: action.blob, seconds } }))
          setTell({ kind: 'draft' })
        })
      case 'cancelVoice':
        return setTell({ kind: 'draft' })
      case 'dropVoice':
        return setDraft((now) => ({ ...now, voice: null }))
      case 'send':
        return void sendTell(action.withName)
      case 'close':
        return closeTell()
    }
  }

  const onAction = (action: MeAction) => {
    switch (action.type) {
      case 'myday':
        return router.push(TASK_ROUTES.myday)
      case 'tell':
        return setTellOpen(true)
      case 'large':
        return void setFloorSetting('large', !settings.large)
      case 'sound':
        return void setFloorSetting('sound', !settings.sound)
      case 'alarm':
        return setAlarmOpen(true)
      case 'person':
        return onFrame({ type: 'sign-out' })
      case 'stay':
        if (stay.busy || !online) return
        setStay({ busy: true, failed: false })
        return void store.setStaySignedIn(action.on).then((done) => {
          feedback(done ? 'success' : 'error')
          setStay({ busy: false, failed: !done })
        })
      case 'language': {
        // The frame's language: two → the other one at once; more → the language window (as the head's button).
        const locales = frame.locales ?? []
        const other = locales.length === 2 ? locales.find((option) => option !== frame.locale) : undefined
        return other ? onFrame({ type: 'locale', locale: other }) : onFrame({ type: 'language', open: true })
      }
      case 'job': {
        const task = taskOfTile(action.key)
        return task ? router.push(TASK_ROUTES[task]) : undefined
      }
      case 'retry':
        setState('loading')
        return void read()
    }
  }

  useFloorKeys({ escape: () => (alarmOpen ? setAlarmOpen(false) : tellOpen ? closeTell() : router.push('/floor')) })

  if (!me) return null
  return (
    <FloorFrameView frame={frame} onFrame={onFrame}>
      <MeView
        model={{
          name: me.worker.displayName,
          role: roleOf(me.permissions),
          profile,
          state,
          departments,
          department: headDepartmentOf(head, locale),
          languageName: FLOOR_LOCALE_NAMES[locale],
          settings,
          stay: me.phone ? { on: me.phone.staySignedIn, until: floorTime(me.session.endsAt, { locale }), minutes: me.session.idleMinutes, busy: stay.busy, failed: stay.failed, online } : null,
          alarm,
          // owr-s5-4 F6: this person's last 12 actions on this phone (the queue), with their ticks; the rows' times in the floor's language.
          // owr-s5-20 step 14 (F6): and the ones that went at once, kept on this device ("✓✓ At the office").
          // owr-s5-39 step 8 (look S5-8): each kept department in the floor's language of now (an older record keeps its stored words).
          record: recordNamedNow(myRecordOf(queueSnapshot.items, me.worker.id, sent), factory),
          locale,
          // My day is the page's own tiles; owb-fl-lm6: Clock in & out is not on the phone's Me; owb-fl-safety: Call for help and
          // Report an incident are. owr-s5-4 (R6 D8): a production station's tablet has its station's tiles here, Clock in & out among
          // them (its old Home had it; the phone never did), Call for help and Report an incident first, right under the card.
          jobs: me.device.mode === 'PHONE' ? meJobsOf(phoneJobsOf(me), me.permissions) : tabletMeJobsOf(me),
          jobsFirst: me.device.mode !== 'PHONE',
          day,
        }}
        onAction={onAction}
      />
      {alarmOpen ? <AlarmWindow onClose={() => setAlarmOpen(false)} /> : null}
      <TellOfficeWindow open={tellOpen} step={tell} draft={draft} online={online} onAction={onTell} />
    </FloorFrameView>
  )
}
