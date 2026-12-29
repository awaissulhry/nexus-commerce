'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { ANONYMOUS_KINDS, type IncidentKind } from '@nexus/factory-domain/safety/incidents/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { saysOwnCall } from '../../frame/view/FloorFrameView'
import { rangElsewhere, saidAnother, useSamePerson } from '../../calls/same'
import type { LostByLeaving } from '../../leave-page'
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
import { readReport, readStart, sendWithoutName, uploadPhoto, type IncidentStart } from './api'
import { takeIncidentOffer, type IncidentOffer } from './handoff'
import {
  EMPTY_DRAFT,
  helpCallName,
  hurtCallOf,
  hurtTypeOf,
  isKnownRefusal,
  kindPicked,
  nextUpload,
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
  type PhotoUpload,
  type ReportBody,
  type Stage,
  type UploadState,
} from './model'
import { STARTS } from './starts'
import { HURT_STATE_ID, type HelpButton } from './view/IncidentParts'
import { bringIntoView } from '../../frame/into-view'
import { IncidentView, type IncidentAction, type IncidentStep, type SentReport } from './view/IncidentView'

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
 *                     until answered, the same body resent; with the network gone it waits in this page (never stored), goes
 *                     by itself when the network is back, or goes with the name instead (saved on the tablet)
 *   after             its number and "Seen by safety at …" (live `incident.seen`, the reconnect and a beat while in view: a
 *                     missed hint), the photos up one at a time (≤ 4, within 30 minutes)
 *   the call for help one tap queues the station's Safety call (else its team leader's) as `andon.call.send` (it works offline;
 *                     a second tap shows the call, never a second one), or opens Call for help
 */

/** While a person hurt waits, how it stands is read again this often. */
const NO_CALLS: HelpStation['open'] = []
const HURT_BEAT_MS = 15_000
const BEAT_MS = 30_000
const RETRY_MS = 15_000

type Open = 'photo' | 'worker' | 'colleague' | 'outside' | null

type Current =
  | { readonly kind: 'report'; readonly stage: Stage; readonly draft: IncidentDraft; readonly open: Open; readonly outsideName: string; readonly busy: boolean; readonly problem: TaskProblem | null }
  | { readonly kind: 'held'; readonly draft: IncidentDraft; readonly why: 'offline' | 'unavailable'; readonly busy: boolean; readonly problem: TaskProblem | null }
  | { readonly kind: 'sent'; readonly report: Omit<SentReport, 'photoHeld'>; readonly capture: boolean }

/** What is lost if this page goes now: a report without a name is kept nowhere else, and neither is a photo that is not up yet. */
const lostByLeaving = (current: Current): LostByLeaving | null =>
  current.kind === 'held' ? 'report' : current.kind === 'sent' && current.report.ticks !== 'refused' && current.report.uploads.some((photo) => photo.state !== 'added' && !photo.refusal) ? 'photo' : null

/** The photos taken with the report, waiting for the office to name it (then named by its number). */
const uploadsOf = (draft: IncidentDraft, number: string | null): PhotoUpload[] => draft.photos.map((photo, index) => ({ id: photo.id, name: photoName(number, index + 1), state: 'waiting' as const }))

const startReport = (offer: IncidentOffer | null): Current => ({
  kind: 'report',
  stage: 'what',
  draft: offer?.kind ? { ...EMPTY_DRAFT, kind: offer.kind } : EMPTY_DRAFT,
  open: null,
  outsideName: '',
  busy: false,
  problem: null,
})

export function FloorIncident() {
  const store = useFloor()
  const { leavePage } = store
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const { frame, onFrame } = store.frame('tile.incident', { showHome: true })
  const { api, me, online, sessionEnded, queue, queueSnapshot, locale } = store
  const offer = useRef<IncidentOffer | null | undefined>(undefined)
  if (offer.current === undefined) offer.current = takeIncidentOffer()
  const [current, setCurrent] = useState<Current>(() => startReport(offer.current ?? null))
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
  /** The report saved in the queue (with the name): its client id; the office's receipt names the incident. */
  const sent = useRef<{ clientEventId: string | null; incidentId: string | null; since: string | null; read: boolean } | null>(null)
  /** The photos taken, by id, until each is up (this page's memory only). */
  const photos = useRef(new Map<string, Blob>())
  /** The report without a name waiting for its answer: the same body and key until the office answers. */
  const unnamed = useRef<{ body: ReportBody; key: string } | null>(null)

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

  // ---- the report with the name: its ticks, its incident, its number and "seen" ---------------------------------------------

  const readSent = useCallback(
    async (incidentId: string) => {
      const answer = await readReport(api, incidentId)
      if (!answer.ok) {
        ended(answer.problem)
        return
      }
      setCurrent((now) => (now.kind === 'sent' && sent.current?.incidentId === incidentId ? { ...now, report: { ...now.report, number: answer.value.number, seenAt: answer.value.seenAt, closed: answer.value.closed } } : now))
    },
    [api, ended],
  )

  useEffect(() => {
    const now = latest.current
    const mine = sent.current
    if (now.kind !== 'sent' || !mine?.clientEventId) return
    const view = queuedView(queueSnapshot, mine.clientEventId)
    if (!view) return
    const refusal = view.refusal ? { code: view.refusal.code, message: view.refusal.message } : null
    const result = view.ticks === 'recorded' ? view.item?.result : null
    if (result && result.type === 'Incident' && !mine.incidentId) {
      mine.incidentId = result.id
      mine.since = new Date().toISOString()
    }
    if (view.ticks !== now.report.ticks || (refusal?.code ?? null) !== (now.report.refusal?.code ?? null)) setCurrent({ ...now, report: { ...now.report, ticks: view.ticks, refusal } })
    if (mine.incidentId && online && !mine.read) {
      mine.read = true
      void readSent(mine.incidentId)
    }
  }, [queueSnapshot, online, readSent])

  useLiveChanges(
    {
      onChange: (change) => {
        const id = sent.current?.incidentId
        if (change.type === 'incident.seen' && id && (change.fields.incidentId === undefined || change.fields.incidentId === id)) void readSent(id)
        if (change.type.startsWith('help_call.')) void readAll()
      },
      onReconnect: () => {
        const id = sent.current?.incidentId
        if (id) void readSent(id)
      },
    },
    Boolean(me) && online,
  )

  // A missed hint (no dispatcher, a dropped stream): read again on a beat while the report waits to be seen.
  const waitsToBeSeen = current.kind === 'sent' && current.report.ticks === 'recorded' && !current.report.seenAt
  useEffect(() => {
    if (!me || !online || !waitsToBeSeen) return
    const beat = window.setInterval(() => {
      const id = sent.current?.incidentId
      if (id && document.visibilityState === 'visible') void readSent(id)
    }, BEAT_MS)
    return () => window.clearInterval(beat)
  }, [me, online, waitsToBeSeen, readSent])

  // ---- what this page alone holds: a report without a name, a photo that is not up yet (../../leave-page.ts) ----
  const lost = lostByLeaving(current)
  useEffect(() => leavePage.holds(lost), [leavePage, lost])
  useEffect(() => leavePage.release, [leavePage])
  useEffect(() => {
    if (lost === null) return
    // The browser's own question, before the page is loaded anew or closed.
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [lost])

  // ---- photos up, one at a time, once the office has the report ------------------------------------------------------------

  const setUpload = (id: string, state: UploadState, refusal: string | null = null) =>
    setCurrent((now) => (now.kind === 'sent' ? { ...now, report: { ...now.report, uploads: now.report.uploads.map((entry) => (entry.id === id ? { ...entry, state, refusal } : entry)) } } : now))

  useEffect(() => {
    if (current.kind !== 'sent' || current.report.ticks !== 'recorded' || !current.report.number || !online) return
    const incidentId = sent.current?.incidentId
    const next = nextUpload(current.report.uploads)
    const blob = next ? photos.current.get(next.id) : null
    if (!incidentId || !next || !blob) return
    setUpload(next.id, 'sending')
    // Named by the report's number once the office gave it (a photo taken before the answer waited without one).
    const name = photoName(current.report.number, current.report.uploads.indexOf(next) + 1)
    void uploadPhoto(api, incidentId, blob, name).then((answer) => {
      if (!answer.ok && ended(answer.problem)) return
      if (answer.ok) photos.current.delete(next.id)
      const refusal = !answer.ok && answer.problem.kind === 'refused' ? (isKnownRefusal(answer.problem.code) ? answer.problem.code : answer.problem.message) : null
      setUpload(next.id, answer.ok ? 'added' : 'failed', refusal)
    })
  }, [current, online, api, ended])

  // ---- the report without a name: online only, the same body and key until answered ----------------------------------------

  const sendUnnamed = useCallback(async () => {
    const waiting = unnamed.current
    const now = latest.current
    if (!waiting || (now.kind !== 'report' && now.kind !== 'held')) return
    if (now.busy) return
    const draft = now.draft
    setCurrent({ ...now, busy: true, problem: null } as Current)
    const answer = await sendWithoutName(api, waiting.body, waiting.key)
    if (!answer.ok) {
      if (ended(answer.problem)) return
      const quiet = answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable'
      if (quiet) {
        setCurrent({ kind: 'held', draft, why: answer.problem.kind === 'offline' ? 'offline' : 'unavailable', busy: false, problem: null })
        return
      }
      // A refusal is an answer: the report goes back to its last step with the reason (nothing was recorded).
      unnamed.current = null
      feedback('error')
      setCurrent({ kind: 'report', stage: 'details', draft, open: null, outsideName: '', busy: false, problem: answer.problem })
      return
    }
    unnamed.current = null
    feedback('success')
    sent.current = { clientEventId: null, incidentId: answer.value.incident.id, since: new Date().toISOString(), read: true }
    setCurrent({
      kind: 'sent',
      capture: false,
      report: { kind: draft.kind!, anonymous: true, ticks: 'recorded', refusal: null, number: answer.value.incident.number, seenAt: null, uploads: uploadsOf(draft, answer.value.incident.number), where: draft.where, place: draft.place },
    })
  }, [api, ended, feedback])

  // Back online (or on a beat while the office does not answer): the waiting report goes by itself.
  useEffect(() => {
    if (current.kind !== 'held' || !online || current.busy) return
    if (current.why === 'offline') {
      void sendUnnamed()
      return
    }
    const timer = window.setTimeout(() => void sendUnnamed(), RETRY_MS)
    return () => window.clearTimeout(timer)
  }, [current, online, sendUnnamed])

  // ---- sending -----------------------------------------------------------------------------------------------------------------

  const sendNamed = async (draft: IncidentDraft) => {
    const body = reportBody({ ...draft, withoutName: false }, locale, { anonymousKinds })
    try {
      const item = await queue.enqueue(QUEUED_KIND, queuedPayload(body))
      sent.current = { clientEventId: item.clientEventId, incidentId: null, since: null, read: false }
      feedback(draft.kind === 'INJURY' ? 'warning' : 'success')
      setCurrent({ kind: 'sent', capture: false, report: { kind: draft.kind!, anonymous: false, ticks: 'saved', refusal: null, number: null, seenAt: null, uploads: uploadsOf(draft, null), where: draft.where, place: draft.place } })
    } catch {
      feedback('error')
      setCurrent({ kind: 'report', stage: 'details', draft, open: null, outsideName: '', busy: false, problem: { kind: 'unavailable' } })
    }
  }

  const send = async () => {
    const now = latest.current
    if (now.kind !== 'report' || sendHeld(now.draft, now.busy)) return
    photos.current = new Map(now.draft.photos.map((photo) => [photo.id, photo.blob]))
    if (!sendsWithoutName(now.draft, anonymousKinds)) return sendNamed(now.draft)
    unnamed.current = { body: reportBody(now.draft, locale, { anonymousKinds, occurredAt: new Date().toISOString() }), key: newIdempotencyKey() }
    if (!online) {
      setCurrent({ kind: 'held', draft: now.draft, why: 'offline', busy: false, problem: null })
      return
    }
    await sendUnnamed()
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
    if (now.kind === 'held') return setCurrent({ kind: 'report', stage: 'details', draft: now.draft, open: null, outsideName: '', busy: false, problem: null })
    if (now.kind === 'sent' && now.capture) return setCurrent({ ...now, capture: false })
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
        if (now.kind === 'sent') {
          if (photoHeld({ online, count: now.report.uploads.length, since: sent.current?.since ?? null })) return
          return setCurrent({ ...now, capture: true })
        }
        return
      }
      case 'taken': {
        const now = latest.current
        if (now.kind === 'report') return setCurrent({ ...now, open: null, draft: { ...now.draft, photos: [...now.draft.photos, { id: nextId(), blob: action.blob, name: photoName(null, now.draft.photos.length + 1) }] } })
        if (now.kind === 'sent') {
          const id = nextId()
          photos.current.set(id, action.blob)
          feedback('success')
          return setCurrent({ ...now, capture: false, report: { ...now.report, uploads: [...now.report.uploads, { id, name: photoName(now.report.number, now.report.uploads.length + 1), state: 'waiting' }] } })
        }
        return
      }
      case 'captureCancel': {
        const now = latest.current
        if (now.kind === 'report') return setCurrent({ ...now, open: null })
        if (now.kind === 'sent') return setCurrent({ ...now, capture: false })
        return
      }
      case 'removePhoto':
        return onReport((now) => ({ ...now, draft: { ...now.draft, photos: now.draft.photos.filter((photo) => photo.id !== action.id) } }))
      case 'retryUpload':
        return setUpload(action.id, 'waiting')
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
        const now = latest.current
        if (now.kind !== 'held' || now.busy) return
        unnamed.current = null
        return void sendNamed({ ...now.draft, withoutName: false })
      }
      case 'retry':
        return void sendUnnamed()
      case 'discard':
        unnamed.current = null
        leavePage.release()
        return router.push('/floor')
      case 'another': {
        const begin = () => {
          sent.current = null
          unnamed.current = null
          photos.current = new Map()
          setCurrent(startReport(null))
        }
        return void (leavePage.asks(begin) || begin())
      }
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

  let step: IncidentStep
  switch (current.kind) {
    case 'report':
      step = { ...current, where, station: stationRef, anonymousKinds, asOf: online ? null : kept, me: meRef, roster }
      break
    case 'held':
      step = current
      break
    case 'sent':
      step = { kind: 'sent', capture: current.capture, report: { ...current.report, photoHeld: photoHeld({ online, count: current.report.uploads.length, since: sent.current?.since ?? null }) } }
      break
  }

  return <IncidentView model={{ frame: saysOwnCall(frame, helpButton.kind === 'open' ? (openHurt()?.id ?? null) : null), online, step, emergency }} onAction={onAction} onFrame={onFrame} />
}
