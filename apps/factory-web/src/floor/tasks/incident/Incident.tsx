'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { ANONYMOUS_KINDS, type IncidentKind } from '@nexus/factory-domain/safety/incidents/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { saysOwnCall } from '../../frame/view/FloorFrameView'
import { rangElsewhere, saidAnother, useSamePerson } from '../../calls/same'
import { useFloorLanguage } from '../../../lib/floor-words/provider'
import { useT } from '../../../lib/i18n/provider'
import { useDepartments } from '../../../lib/department/use-departments'
import { useLiveChanges } from '../../../record-panels/live'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { useFloorKeys } from '../../keys'
import { addDetails, readHelpStation, type HelpStation } from '../help/api'
import { followCall, SEEN_CALLS } from '../help/follow'
import { hurtsWaiting, pressHurt } from '../help/hurt'
import { siteNumberOf } from '../../frame/site-number'
import { numberHere } from '../help/kept'
import { asksPlace, CALL_ANSWER, closePayload, queuedCalls } from '../help/model'
import { TASK_ROUTES } from '../routes'
import { queuedView } from '../shared/queued'
import type { TaskProblem } from '../shared/task-api'
import { readStart, type IncidentStart } from './api'
import { takeIncidentOffer, type IncidentOffer } from './handoff'
import {
  EMPTY_DRAFT,
  helpCallName,
  hurtCallOf,
  hurtTypeOf,
  kindPicked,
  offeredWhere,
  outsideHeld,
  personHeld,
  photoHeld,
  photoName,
  QUEUED_KIND,
  queuedPayload,
  reportBody,
  sendHeld,
  sendsWithoutName,
  whereId,
  whereTiles,
  workerHeld,
  type IncidentDraft,
  type Stage,
} from './model'
import { STARTS } from './starts'
import type { UnsentReport } from './unsent'
import { HURT_STATE_ID, type HelpButton } from './view/IncidentParts'
import { bringIntoView } from '../../frame/into-view'
import { IncidentView, type IncidentAction, type IncidentStep } from './view/IncidentView'

/**
 * The live SCR-230 (`/floor/incident`; B-W2b-137 on the merged API of B-W2b-125). The report opens at once, network or not:
 * 112 is factory-domain's and "here" is this tablet's own station, so someone hurt never waits for a read. The start
 * (`GET /safety/floor/incidents/start`: the first aiders, this station's machines, the site's areas) and the station's call
 * types (`GET /production/calls/station`) only add to it, kept for the visit with their time for an offline open.
 *
 *   with the name     saved in the tablet's queue first (`safety.incident.report`, B-W0-30), sent at once when the network is
 *                     there: the two ticks, then the office's receipt names the incident. Not an online try first: the API
 *                     hashes the report's time into the request, so a try and a queued retry of one id would be refused as a
 *                     reused id after a lost answer (named in the notes); the queue sends ONE body under ONE id.
 *   without the name  a near miss or a hazard naming nobody, ONLINE only (the queue's ledger names the tablet): one key kept
 *                     until answered, the same body resent; with the network gone it waits in the app's memory (never
 *                     stored), goes by itself when the network is back, whatever page is open (unsent.ts), or goes with the
 *                     name instead (saved on the tablet)
 *   after             its number and "Seen by safety at …" (live `incident.seen`, the reconnect and a beat while in view: a
 *                     missed hint), the photos up one at a time (≤ 4, within 30 minutes)
 *   the call for help one tap queues the station's Safety call (else its team leader's) as `andon.call.send` (it works offline;
 *                     a second tap shows the call, never a second one), or opens Call for help
 */

/** While a person hurt waits, how it stands is read again this often. */
const NO_CALLS: HelpStation['open'] = []
const HURT_BEAT_MS = 15_000
const BEAT_MS = 30_000

type Open = 'photo' | 'worker' | 'colleague' | 'outside' | null

type Current =
  | { readonly kind: 'report'; readonly stage: Stage; readonly draft: IncidentDraft; readonly open: Open; readonly outsideName: string; readonly busy: boolean; readonly problem: TaskProblem | null }
  /** It was sent: it is in the app's book now, which sends it and its photos whatever page is open (unsent.ts). */
  | { readonly kind: 'mine'; readonly id: string; readonly capture: boolean }

const startReport = (offer: IncidentOffer | null): Current => ({
  kind: 'report',
  stage: 'what',
  draft: offer?.kind ? { ...EMPTY_DRAFT, kind: offer.kind } : EMPTY_DRAFT,
  open: null,
  outsideName: '',
  busy: false,
  problem: null,
})

const EMPTY_FORM = startReport(null) as Extract<Current, { kind: 'report' }>

export function FloorIncident() {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const { frame, onFrame } = store.frame('tile.incident', { showHome: true })
  const { api, me, online, sessionEnded, queue, queueSnapshot, locale, unsent, unsentNow } = store
  const offer = useRef<IncidentOffer | null | undefined>(undefined)
  if (offer.current === undefined) offer.current = takeIncidentOffer()
  const [current, setCurrent] = useState<Current>(() => {
    const asked = unsentNow.asked
    return asked && unsent.of(asked)?.person === me?.worker.id ? { kind: 'mine', id: asked, capture: false } : startReport(offer.current ?? null)
  })
  const latest = useRef(current)
  latest.current = current
  const [start, setStart] = useState<{ value: IncidentStart; asOf: string | null } | null>(() => {
    const kept = STARTS.get('start')
    return kept ? { value: kept.value, asOf: kept.asOf } : null
  })
  const [help, setHelp] = useState<HelpStation | null>(() => SEEN_CALLS.get('station')?.value ?? null)
  /** The call for help this screen saved on the tablet (its two ticks). */
  const [helpSent, setHelpSent] = useState<{ clientEventId: string } | null>(null)
  /** The call could neither be kept here nor sent; where the person is: being told, or it did not go. */
  const [helpFailed, setHelpFailed] = useState(false)
  /** The saved call the station was read for once the office had it: what that read does not show is closed. */
  const [readSince, setReadSince] = useState<string | null>(null)
  const [placing, setPlacing] = useState<'busy' | 'failed' | null>(null)
  const { departments } = useDepartments(api, { locale: store.floorLocale })
  /** The call whose recording made the station be read again (once per call). */
  const helpFollowed = useRef<string | null>(null)
  const ended = useCallback(
    (problem: TaskProblem): boolean => {
      if (problem.kind !== 'signedOut') return false
      void sessionEnded()
      return true
    },
    [sessionEnded],
  )

  // ---- what the tablet reads (never waited for) ----------------------------------------------------------------------------

  const readAll = useCallback(async () => {
    const [answer, calls] = await Promise.all([readStart(api), readHelpStation(api)])
    if (answer.ok) {
      STARTS.keep('start', answer.value)
      setStart({ value: answer.value, asOf: null })
    } else if (ended(answer.problem)) return false
    if (calls.ok) {
      SEEN_CALLS.keep('station', calls.value)
      setHelp(calls.value)
    }
    return calls.ok
  }, [api, ended])

  useEffect(() => {
    if (me && online) void readAll()
  }, [me, online, readAll])

  const anonymousKinds: readonly IncidentKind[] = start?.value.anonymousKinds ?? ANONYMOUS_KINDS
  const station = me?.device.station ?? null
  const stationRef = useMemo(() => (station ? { code: station.code, name: station.name } : null), [station])
  const offered = offer.current?.machine ?? null
  const where = useMemo(() => whereTiles({ station: stationRef, machines: start?.value.here?.machines ?? [], areas: start?.value.areas ?? [], offered }), [stationRef, start, offered])
  // A tablet has the names of its site; an own phone has only its person's, so the site's come with the first read (never kept on the phone).
  const roster = useMemo(() => {
    const own = (store.device?.roster ?? []).map((person) => ({ id: person.id, name: person.displayName }))
    return own.length > 1 ? own : (start?.value.colleagues ?? own)
  }, [store.device, start])
  const meRef = me ? { id: me.worker.id, name: me.worker.displayName } : null

  // The machine report passed its machine on: Where? offers it picked, once its tile is known.
  useEffect(() => {
    const now = latest.current
    if (now.kind !== 'report' || now.draft.where || !offered) return
    const picked = offeredWhere(where, offered.id)
    if (picked) setCurrent({ ...now, draft: { ...now.draft, where: picked } })
  }, [where, offered])

  // ---- the report that was sent: how it stands, its number and "seen" (unsent.ts) -------------------------------------------

  const mineId = current.kind === 'mine' ? current.id : null
  const mine = unsentNow.reports.find((report) => report.id === mineId) ?? null
  const incidentId = mine?.incidentId ?? null
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
      unsent.show(null)
    }
  }, [unsent])
  useEffect(() => unsent.show(mineId), [unsent, mineId])
  // A line was tapped for it (on this page too).
  useEffect(() => {
    const asked = unsentNow.asked === null ? null : unsent.takeAsked()
    if (asked !== null) setCurrent({ kind: 'mine', id: asked, capture: false })
  }, [unsent, unsentNow.asked])
  const wasTicks = useRef<{ readonly id: string; readonly ticks: UnsentReport['ticks'] } | null>(null)
  useEffect(() => {
    const before = wasTicks.current
    wasTicks.current = mine && { id: mine.id, ticks: mine.ticks }
    if (!mine?.anonymous) return
    // The office said no: the report goes back to its last step with the reason (nothing was recorded).
    if (mine.ticks === 'refused') {
      const { problem } = mine
      const draft = unsent.take(mine.id)
      feedback('error')
      return setCurrent({ ...EMPTY_FORM, stage: 'details', draft: draft ?? EMPTY_DRAFT, problem })
    }
    if (before?.id === mine.id && before.ticks !== 'recorded' && mine.ticks === 'recorded') feedback('success')
  }, [unsent, mine, feedback])
  // It is out of the book: an empty form, unless the page went on by itself meanwhile (what was written is back in it).
  useEffect(() => {
    if (mineId !== null && mine === null) setCurrent((now) => (now.kind === 'mine' && now.id === mineId ? EMPTY_FORM : now))
  }, [mineId, mine])

  useLiveChanges(
    {
      onChange: (change) => {
        if (change.type === 'incident.seen' && mineId && incidentId && (change.fields.incidentId === undefined || change.fields.incidentId === incidentId)) void unsent.refresh(mineId)
        if (change.type.startsWith('help_call.')) void readAll()
      },
      onReconnect: () => {
        if (mineId) void unsent.refresh(mineId)
      },
    },
    Boolean(me) && online,
  )

  // A missed hint (no dispatcher, a dropped stream): read again on a beat while the report waits to be seen.
  const waitsToBeSeen = incidentId !== null && !mine?.seenAt
  useEffect(() => {
    if (!me || !online || !waitsToBeSeen) return
    const beat = window.setInterval(() => {
      if (mineId && document.visibilityState === 'visible') void unsent.refresh(mineId)
    }, BEAT_MS)
    return () => window.clearInterval(beat)
  }, [me, online, waitsToBeSeen, unsent, mineId])

  // ---- sending -----------------------------------------------------------------------------------------------------------------

  const sendNamed = async (draft: IncidentDraft) => {
    // The form takes nothing more from the tap on: a second tap is no second report.
    setCurrent({ ...EMPTY_FORM, stage: 'details', draft, busy: true })
    const body = reportBody({ ...draft, withoutName: false }, locale, { anonymousKinds })
    try {
      const item = await queue.enqueue(QUEUED_KIND, queuedPayload(body))
      unsent.add({ id: item.clientEventId, person: me!.worker.id, draft, body: null }, open.current)
      feedback(draft.kind === 'INJURY' ? 'warning' : 'success')
      setCurrent({ kind: 'mine', id: item.clientEventId, capture: false })
    } catch {
      feedback('error')
      setCurrent({ kind: 'report', stage: 'details', draft, open: null, outsideName: '', busy: false, problem: { kind: 'unavailable' } })
    }
  }

  const send = async () => {
    const now = latest.current
    if (now.kind !== 'report' || sendHeld(now.draft, now.busy)) return
    if (!sendsWithoutName(now.draft, anonymousKinds)) return sendNamed(now.draft)
    const id = newIdempotencyKey()
    unsent.add({ id, person: me!.worker.id, draft: now.draft, body: reportBody(now.draft, locale, { anonymousKinds, occurredAt: new Date().toISOString() }) }, true)
    setCurrent({ kind: 'mine', id, capture: false })
  }

  // ---- the call for help ------------------------------------------------------------------------------------------------------

  // One tap sends the call for a person hurt, by its code: no station, no kind at the site, no read and no network can stop it.
  const helpType = hurtTypeOf(help)
  const hurtsQueued = useMemo(() => hurtsWaiting(queuedCalls(queueSnapshot.items), me?.worker.id ?? null, help) /* one for each person hurt */, [queueSnapshot.items, me, help])
  const hurtQueued = hurtsQueued[0] ?? null
  // owr-s5-n1 (look17b L17b-2 (2)): on an Urdu floor the call's name in the floor's Urdu where the site names it in no Urdu
  const ti = useT('floor-incident')
  const urdu = useFloorLanguage() === 'ur' ? ti : null
  /** The calls whose "By mistake" the office refused, because the call was pressed again since: they are open, and this page says so. */
  const refusedEnds = queueSnapshot.items.flatMap((item) => (item.kind === CALL_ANSWER && item.refusal?.code === 'CALLED_AGAIN' ? [String(item.payload.callId)] : [])).join(' ')
  const helpButton = useMemo<HelpButton>(() => {
    const label = helpType ? helpCallName(helpType, locale, urdu) : ti('emergency.callName.SAFETY')
    const view = helpSent ? queuedView(queueSnapshot, helpSent.clientEventId) : null
    const open = hurtCallOf(help, new Date(), view?.item?.result?.id ?? null)
    if (open && (open.status === 'SENT' || open.status === 'SEEN' || open.status === 'ON_THE_WAY') && view?.ticks !== 'refused') {
      return { kind: 'open', label, status: open.status, place: asksPlace(open) ? (placing ?? 'ask') : null, heard: open.heard ?? null, comers: open.comers ?? [], sentAt: open.sentAt, notOver: refusedEnds.split(' ').includes(open.id) }
    }
    // The office has it, and the read after that shows it no more: it is over. Never "called" for a call nobody comes to any more.
    const over = view?.ticks === 'recorded' && readSince === helpSent?.clientEventId
    const waiting = { pressedAt: hurtsQueued.at(-1)?.at ?? null, count: hurtsQueued.length }
    if (view && !over) return { kind: 'queued', label, ticks: view.ticks, refusal: view.refusal?.message ?? null, ...waiting }
    if (hurtQueued) return { kind: 'queued', label, ticks: queuedView(queueSnapshot, hurtQueued.clientEventId)?.ticks ?? 'saved', refusal: null, ...waiting }
    if (help?.closedHurt && help.closedHurt.by !== 'YOU') return { kind: 'closed', label, by: help.closedHurt.by }
    return { kind: 'send', label, failed: helpFailed }
  }, [help, helpType, helpSent, readSince, helpFailed, placing, queueSnapshot, hurtsQueued, hurtQueued, refusedEnds, locale, urdu, ti])

  // How the call stands is read again on a beat too: whoever waits for help never looks at an old state because one hint was lost.
  const waitsForHelp = helpButton.kind === 'open' || helpButton.kind === 'queued'
  useEffect(() => {
    if (!me || !online || !waitsForHelp) return
    const beat = window.setInterval(() => {
      if (document.visibilityState === 'visible') void readAll()
    }, HURT_BEAT_MS)
    return () => window.clearInterval(beat)
  }, [me, online, waitsForHelp, readAll])

  // Pressed on the page before this one (Help, a basket): it is followed here as if it was pressed here.
  useEffect(() => {
    if (!helpSent && hurtQueued) setHelpSent({ clientEventId: hurtQueued.clientEventId })
  }, [helpSent, hurtQueued])

  useEffect(() => {
    if (refusedEnds !== '' && online) void readAll()
  }, [refusedEnds, online, readAll])

  // Once the office has the call, the station is read again: "Help is called · seen · on the way".
  useEffect(() => {
    if (!helpSent || !online) return
    const view = queuedView(queueSnapshot, helpSent.clientEventId)
    if (view?.ticks !== 'recorded' || helpFollowed.current === helpSent.clientEventId) return
    helpFollowed.current = helpSent.clientEventId
    void readAll().then((read) => (read ? setReadSince(helpSent.clientEventId) : undefined))
  }, [helpSent, queueSnapshot, online, readAll])

  /** Pressed on the card of the open call ("Call again") it rings that one; the red button with no card is a call of its own, unless it is of the same place. */
  const callHelp = async (another = false) => {
    setHelpFailed(false)
    const pressed = await pressHurt({ api, queue, waiting: hurtQueued, another, again: helpButton.kind === 'open' })
    feedback(pressed.kind === 'failed' ? 'error' : 'success')
    bringIntoView(HURT_STATE_ID)
    if (pressed.kind === 'kept') return setHelpSent({ clientEventId: pressed.clientEventId })
    setHelpFailed(pressed.kind === 'failed')
    if (pressed.kind === 'sent') await readAll()
  }

  /** The open call this page speaks of. */
  const openHurt = () => hurtCallOf(help, new Date(), helpSent ? (queuedView(queueSnapshot, helpSent.clientEventId)?.item?.result?.id ?? null) : null)

  // Two open calls: the newer one asks if it is the same person (calls/same.ts). After an answer the page speaks of the one that stays.
  const shownHurt = helpButton.kind === 'open' ? openHurt() : null
  const lastPress = helpSent ? (queuedView(queueSnapshot, helpSent.clientEventId)?.item ?? null) : null
  const rang = shownHurt !== null && lastPress?.state === 'recorded' && lastPress.result ? rangElsewhere(shownHurt, { callId: lastPress.result.id, another: lastPress.payload.another === true }, help) : false
  const same = useSamePerson({ api, open: help?.open ?? NO_CALLS, shownId: shownHurt?.id ?? null, online, rang, again: lastPress?.payload.again === true, another: saidAnother(queueSnapshot.items, shownHurt?.id ?? null), onAnother: () => void callHelp(true), reread: readAll, onShow: () => setHelpSent(null) })

  /** Where the person is, told on the call that is out already: a failure only says to tap again. */
  const sayPlace = async (departmentId: string) => {
    const call = openHurt()
    if (!call || !online || placing === 'busy') return
    setPlacing('busy')
    const answer = await addDetails(api, call, { departmentId }, newIdempotencyKey())
    if (!answer.ok && ended(answer.problem)) return
    feedback(answer.ok ? 'success' : 'error')
    if (answer.ok) await readAll()
    setPlacing(answer.ok ? null : 'failed')
    if (answer.ok) bringIntoView(HURT_STATE_ID)
  }

  /** "By mistake", said yes to: the call is taken back and the red button is there again. */
  const takeBack = async () => {
    const call = hurtCallOf(help, new Date(), helpSent ? (queuedView(queueSnapshot, helpSent.clientEventId)?.item?.result?.id ?? null) : null)
    if (!call) return
    try {
      await queue.enqueue(CALL_ANSWER, closePayload(call, 'CANCELLED'))
      feedback('success')
      setHelpSent(null)
      setHelp((now) => (now ? { ...now, open: now.open.filter((entry) => entry.id !== call.id), tiles: now.tiles.map((tile) => (tile.open?.id === call.id ? { ...tile, open: null } : tile)) } : now))
    } catch {
      feedback('error')
    }
  }

  // ---- what the person does ---------------------------------------------------------------------------------------------------

  const back = () => {
    const now = latest.current
    if (now.kind === 'report') {
      if (now.open) return setCurrent({ ...now, open: null, outsideName: '' })
      if (now.stage === 'details') return setCurrent({ ...now, stage: 'where', problem: null })
      if (now.stage === 'where') return setCurrent({ ...now, stage: 'what' })
      return router.push('/floor')
    }
    if (now.kind === 'mine' && now.capture) return setCurrent({ ...now, capture: false })
    router.push('/floor')
  }

  const onReport = (change: (now: Extract<Current, { kind: 'report' }>) => Current | null) => {
    const now = latest.current
    if (now.kind !== 'report') return
    const next = change(now)
    if (next) setCurrent(next)
  }

  const nextId = () => globalThis.crypto.randomUUID()

  const onAction = (action: IncidentAction) => {
    switch (action.type) {
      case 'kind':
        return onReport((now) => {
          const draft = kindPicked(now.draft, action.kind, anonymousKinds)
          return { ...now, draft, problem: null, stage: action.advance ? 'where' : now.stage }
        })
      case 'where':
        // "Somewhere else" asks for words, and their field stands under all the places: a press brings it up, ready to write in.
        if (action.advance && action.id === whereId({ kind: 'elsewhere' })) bringIntoView('fw-in-place', true)
        return onReport((now) => {
          const picked = where.find((tile) => whereId(tile) === action.id)
          if (!picked) return null
          return { ...now, draft: { ...now.draft, where: picked }, problem: null, stage: action.advance && picked.kind !== 'elsewhere' ? 'details' : now.stage }
        })
      case 'place':
        return onReport((now) => ({ ...now, draft: { ...now.draft, place: action.text } }))
      case 'next':
        return onReport((now) => {
          if (now.stage === 'what') return now.draft.kind ? { ...now, stage: 'where' } : null
          if (now.stage === 'where') return now.draft.where && !(now.draft.where.kind === 'elsewhere' && now.draft.place.trim() === '') ? { ...now, stage: 'details' } : null
          return null
        })
      case 'back':
        return back()
      case 'home':
        return router.push('/floor')
      case 'send':
        return void send()
      case 'withoutName':
        return onReport((now) => ({ ...now, draft: { ...now.draft, withoutName: action.on } }))
      case 'openWords':
        return onReport((now) => ({ ...now, draft: { ...now.draft, wordsOpen: true } }))
      case 'words':
        return onReport((now) => ({ ...now, draft: { ...now.draft, words: action.text } }))
      case 'capture': {
        const now = latest.current
        if (now.kind === 'report') {
          if (photoHeld({ online, count: now.draft.photos.length })) return
          return setCurrent({ ...now, open: 'photo' })
        }
        if (now.kind === 'mine') {
          if (!mine || photoHeld({ online, count: mine.uploads.length, since: mine.since })) return
          return setCurrent({ ...now, capture: true })
        }
        return
      }
      case 'taken': {
        const now = latest.current
        if (now.kind === 'report') return setCurrent({ ...now, open: null, draft: { ...now.draft, photos: [...now.draft.photos, { id: nextId(), blob: action.blob, name: photoName(null, now.draft.photos.length + 1) }] } })
        if (now.kind === 'mine') {
          unsent.addPhoto(now.id, { id: nextId(), blob: action.blob })
          feedback('success')
          return setCurrent({ ...now, capture: false })
        }
        return
      }
      case 'captureCancel': {
        const now = latest.current
        if (now.kind === 'report') return setCurrent({ ...now, open: null })
        if (now.kind === 'mine') return setCurrent({ ...now, capture: false })
        return
      }
      case 'removePhoto':
        return onReport((now) => ({ ...now, draft: { ...now.draft, photos: now.draft.photos.filter((photo) => photo.id !== action.id) } }))
      case 'retryUpload':
        return mineId ? unsent.again(mineId, action.id) : undefined
      case 'addMe':
        return onReport((now) => {
          if (!meRef || personHeld(now.draft, 'ME', { meId: meRef.id })) return null
          return { ...now, draft: { ...now.draft, people: [...now.draft.people, { id: nextId(), who: 'ME', workerId: meRef.id, name: meRef.name, involvement: 'INJURED' }] } }
        })
      case 'addWorker':
        return onReport((now) => (meRef && !personHeld(now.draft, 'WORKER', { meId: meRef.id }) ? { ...now, open: 'worker' } : null))
      // No list of names here: a colleague all the same, by name or not named yet; never somebody from outside.
      case 'addColleague':
        return onReport((now) => (meRef && !personHeld(now.draft, 'COLLEAGUE', { meId: meRef.id }) ? { ...now, open: 'colleague', outsideName: '' } : null))
      case 'addOutside':
        return onReport((now) => (meRef && !personHeld(now.draft, 'OUTSIDE', { meId: meRef.id }) ? { ...now, open: 'outside', outsideName: '' } : null))
      case 'pickWorker':
        return onReport((now) => {
          const person = roster.find((entry) => entry.id === action.workerId)
          if (!person || !meRef || workerHeld(now.draft, person.id, meRef.id)) return { ...now, open: null }
          return { ...now, open: null, draft: { ...now.draft, people: [...now.draft.people, { id: nextId(), who: 'WORKER', workerId: person.id, name: person.name, involvement: 'INJURED' }] } }
        })
      case 'outsideName':
        return onReport((now) => ({ ...now, outsideName: action.text }))
      case 'addOutsideName':
        return onReport((now) => {
          if (now.open === 'colleague') return { ...now, open: null, outsideName: '', draft: { ...now.draft, people: [...now.draft.people, { id: nextId(), who: 'COLLEAGUE', name: now.outsideName.trim(), involvement: 'INJURED' }] } }
          if (outsideHeld(now.outsideName)) return null
          return { ...now, open: null, outsideName: '', draft: { ...now.draft, people: [...now.draft.people, { id: nextId(), who: 'OUTSIDE', name: now.outsideName.trim(), involvement: 'INJURED' }] } }
        })
      case 'closeOpen':
        return onReport((now) => ({ ...now, open: null, outsideName: '' }))
      case 'involvement':
        return onReport((now) => ({ ...now, draft: { ...now.draft, people: now.draft.people.map((person) => (person.id === action.id ? { ...person, involvement: action.involvement } : person)) } }))
      case 'removePerson':
        return onReport((now) => ({ ...now, draft: { ...now.draft, people: now.draft.people.filter((person) => person.id !== action.id) } }))
      case 'withName': {
        if (!mineId || !mine?.unnamed || mine.busy) return
        const draft = unsent.take(mineId)
        return draft ? void sendNamed({ ...draft, withoutName: false }) : undefined
      }
      case 'retry':
        return mineId ? unsent.again(mineId) : undefined
      case 'discard':
        if (mineId) unsent.take(mineId)
        return router.push('/floor')
      case 'another':
        return setCurrent(EMPTY_FORM)
      case 'callHelp':
        return void callHelp()
      case 'callAnother':
        return void callHelp(true)
      case 'hurtMistake':
        return void takeBack()
      case 'hurtPlace':
        return void sayPlace(action.departmentId)
      case 'openHelp': {
        const call = openHurt()
        if (call) followCall(call.id)
        return router.push(TASK_ROUTES.help)
      }
    }
  }

  useFloorKeys({ escape: back })

  if (!me || !meRef) return null

  const kept = start ? (start.asOf ?? null) : null
  const emergency = {
    number: start?.value.emergency.number ?? numberHere(me.device.id, siteNumberOf(me, store.device)),
    dials: (me.device.mode ?? store.device?.device.mode) === 'PHONE',
    firstAiders: start?.value.emergency.firstAiders ?? null,
    asOf: online ? null : kept,
    help: helpButton,
    same,
    departments,
    stoodAt: help?.stoodAt ?? null,
    online,
  }

  const form = (now: Extract<Current, { kind: 'report' }>): IncidentStep => ({ ...now, where, station: stationRef, anonymousKinds, asOf: online ? null : kept, me: meRef, roster })
  const step = ((): IncidentStep => {
    if (current.kind === 'report') return form(current)
    if (!mine) return form(EMPTY_FORM)
    // Its first request is on the way: the form stays as it was, and takes nothing more.
    if (mine.unnamed && (mine.why === null || mine.ticks === 'refused')) return form({ ...EMPTY_FORM, stage: 'details', draft: mine.unnamed.draft, busy: true })
    if (mine.unnamed) return { kind: 'held', draft: mine.unnamed.draft, why: mine.why ?? 'unavailable', busy: mine.busy, problem: null }
    return { kind: 'sent', capture: current.capture, report: { ...mine, photoHeld: photoHeld({ online, count: mine.uploads.length, since: mine.since }) } }
  })()
  // A line about another report opens it here only while nothing of a new one is written.
  const writes = current.kind === 'report' && (current.stage !== 'what' || current.draft.kind !== null)
  const framed = writes && frame.unsent ? { ...frame, unsent: { ...frame.unsent, opens: false } } : frame

  return <IncidentView model={{ frame: saysOwnCall(framed, helpButton.kind === 'open' ? (openHurt()?.id ?? null) : null), online, step, emergency }} onAction={onAction} onFrame={onFrame} />
}
