'use client'

import type { ReactNode } from 'react'
import { ArrowLeft, BellRing, Camera, Check, CircleAlert, ClipboardPen, Flag, HardHat, House, MapPin, MessageSquarePlus, Mic, Package, RotateCw, ScanLine, ShieldAlert, ShieldCheck, TriangleAlert, Users, WifiOff, Wrench, X } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { FloorActionBar, FloorButton, FloorList, FloorListRow, FloorTile, FloorTileGrid, QuantityPad, qtyHeldReason, type FloorActions, type FloorTone } from '@nexus/ui/floor'
import { FloorCard } from '@nexus/ui/floor/FloorCard/index'
import { FloorElapsed } from '@nexus/ui/floor/FloorElapsed/index'
import { ReasonGrid, type ReasonTile } from '@nexus/ui/floor/ReasonGrid/index'
import type { MaterialReason } from '@nexus/factory-domain/production/calls/rules'
import { departmentIconOf } from '../../../../lib/department/icons'
import type { Department } from '../../../../lib/department/model'
import { useReasonWords } from '../../../../lib/ds-words/reason-grid'
import { Modal, Textarea, Timeline, useDsWords } from '../../../../lib/i18n/ds-parts'
import { formatTime } from '../../../../lib/i18n/format'
import { INTL_LOCALE, type Locale } from '../../../../lib/i18n/locales'
import type { Translate } from '../../../../lib/i18n/messages'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { callAskWords } from '../../../../lib/line-board/model'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../../frame/view/FloorFrameView'
import { EmergencyLine } from '../../../frame/view/EmergencyLine'
import { FloorState } from '../../../frame/view/FloorState'
import { useFloorPhotoWords } from '../../../basket/photo/words'
import { tilesOf } from '../../reasons/model'
import { glyphOf } from '../../reasons/view/ReasonPicker'
import type { TaskProblem } from '../../shared/task-api'
import { ProblemState, TaskLine, Ticks, type TickState } from '../../shared/view/TaskParts'
import type { StationMachine } from '../../machine/api'
import { labelOf } from '../../machine/model'
import { CaptureStep } from '../../machine/view/MediaParts'
import { HURT_TILE, type CallType, type HelpCall, type HelpStation } from '../api'
import { helpOffer, type CallOffer, type PictureTile } from '../six'
import { HurtButton } from './HurtButton'
import { SixPictures } from './SixPictures'
import { askReasons, asksPlace, callWords, comingOf, DANGER_AFTER_MS, detailsHeld, followUpOf, isKnownRefusal, isOf, NOTE_MAX, progressOf, QUANTITY_BOUNDS, WARN_AFTER_MS, type AskDraft, type QueuedCall, type Who } from '../model'
import { HelpedWindow } from '../../../calls/view/HelpedWindow'
import { ComingLines } from '../../../calls/view/ComingLines'
import { ClosedHurt } from '../../../calls/view/ClosedHurt'
import { HeardLine } from '../../../calls/view/HeardLine'
import { NotSentYet } from '../../../calls/view/NotSentYet'
import { NumberLine } from '../../../calls/view/NumberLine'
import '../help.css'
import { useDataLanguage } from '../../../../lib/floor-words/data-words'

/**
 * SCR-172 — Floor › Call for help (B-W2b-70; design floor.help, MES-142, -143, -145): one job per screen inside the floor
 * frame, tablet first, centred.
 *
 *   What is wrong?    "Someone is hurt" (the red page), then six pictures (./SixPictures, ../six.ts), then the site's other calls: one tap
 *                     sends, on every device, also where no station and no department is known: a call for help never waits for a
 *                     question. A picture whose call is open or still on this device shows it, never a second call (a SAFETY call that
 *                     names nobody: only for a minute, then it stands in a list under the pictures). Offline, honestly: the call waits
 *                     here, so call out loud or use the line lamp
 *   Which machine?    only where the station has machines: one tap reports it as stopped; or the tag, or a call without the machine
 *   Where are you?    asked on the call's own card AFTER it went out, only when its sender stood at no station: one tap
 *   Your call         type, sent time, the elapsed time big, who acknowledged ("Paolo · Line 1 team · on the way")
 *   Who is coming     Sent → Seen → On the way → Solved, with times
 *   By mistake        takes the call back in one press while nobody comes; with somebody on the way it asks first
 *   A photo, say it   put on the open call (they need the network: the call is out already)
 *   Add details       words added to the open call (call first, explain after); the photo held with its reason. A material
 *                     call asks why (a reason tile), then how much, each its own screen (B-W2b-81; MES-137)
 *   Cancel this call? a confirm that names who is on the way; Enter keeps the call
 *
 * Never money. The view fetches nothing: the container (Help.tsx) reads and maps.
 */

export type HelpStep =
  | { readonly kind: 'loading' }
  | { readonly kind: 'tiles' }
  /** Which machine? The station's machines: a tap reports one as stopped. */
  | { readonly kind: 'machines' }
  /** The machine's report: saved here, sent, recorded (`requestId`: then "It works again" can go). */
  | { readonly kind: 'machine'; readonly name: string; readonly clientEventId: string; readonly ticks: TickState; readonly refusal: Refusal | null; readonly requestId: string | null; readonly works?: 'busy' | 'done' | 'failed' | null }
  /** A photo or a voice note for the open call. */
  | { readonly kind: 'media'; readonly callId: string; readonly media: 'PHOTO' | 'AUDIO'; readonly busy?: boolean; readonly failed?: boolean }
  | { readonly kind: 'call'; readonly callId: string; readonly cancelling?: boolean; /** "It's solved" of a hurt person: asked if they are helped. */ readonly solving?: boolean; readonly done?: 'details' | 'ask' | 'place' | 'media' | null; readonly placing?: 'busy' | 'failed' | null }
  | { readonly kind: 'queued'; readonly clientEventId: string; readonly typeId: string; readonly ticks: TickState; readonly refusal: Refusal | null }
  | { readonly kind: 'details'; readonly callId: string; readonly words: string; readonly ask?: AskDraft | null; readonly busy?: boolean; readonly problem?: TaskProblem | null }
  | { readonly kind: 'closed'; readonly clientEventId: string; readonly what: 'SOLVED' | 'CANCELLED'; readonly type: string; readonly ticks: TickState; readonly refusal: Refusal | null }
  | { readonly kind: 'problem'; readonly problem: TaskProblem }

interface Refusal {
  readonly code: string
  readonly message: string
}

export interface HelpViewModel {
  readonly frame: FrameModel
  readonly online: boolean
  /** The emergency number of the site. */
  readonly number: string | null
  /** This person's call for a person hurt that the office has not yet: where it stands. Null: none. */
  readonly unsent?: TickState | null
  readonly step: HelpStep
  readonly station: HelpStation | null
  /** The open calls no tile shows (a SAFETY call that names nobody: its tile is free for the next person). */
  readonly loose?: readonly HelpCall[]
  /** The station as this tablet read it, with the time (offline). */
  readonly asOf: string | null
  /** The calls saved on this tablet and not yet recorded. */
  readonly queued: readonly QueuedCall[]
  /** The machines of this station the person may report; empty: the picture "Machine is broken" calls at once. */
  readonly machines?: readonly StationMachine[]
  /** This device scans baskets: what is about one stands behind one tile. */
  readonly baskets?: boolean
  /** The factory's departments, for "Where are you?" (asked after a call sent from no station). */
  readonly departments?: readonly Department[]
  readonly timeZone?: string
}

export type HelpAction =
  | { type: 'tile'; typeId: string }
  | { type: 'hurt' }
  | { type: 'danger' }
  /** It is about a basket: scan it. */
  | { type: 'basket' }
  | { type: 'picture'; tile: PictureTile<CallOffer> }
  /** The machine that stands; the tag; none of the list: the call without a machine. */
  | { type: 'stopped'; machineId: string }
  | { type: 'scanTag' }
  | { type: 'noMachine' }
  | { type: 'worksAgain' }
  | { type: 'media'; media: 'PHOTO' | 'AUDIO' }
  | { type: 'captured'; blob: Blob }
  /** An open call no tile shows: its card. */
  | { type: 'call'; callId: string }
  | { type: 'back' }
  | { type: 'home' }
  | { type: 'solved' }
  | { type: 'askCancel' }
  | { type: 'keep' }
  | { type: 'cancel' }
  | { type: 'details' }
  | { type: 'words'; text: string }
  | { type: 'reason'; code: MaterialReason }
  | { type: 'quantity'; value: number | null }
  | { type: 'addWords' }
  | { type: 'sendDetails' }
  /** Where the person is, on a call that went out from no station. */
  | { type: 'place'; departmentId: string }
  /** Nothing could be read and nothing is kept: read again. */
  | { type: 'again' }
  | { type: 'machine' }
  /** B-W2b-137: a Safety call is followed by Report an incident (SCR-230). */
  | { type: 'incident' }

export interface HelpViewProps {
  model: HelpViewModel
  onAction?: (action: HelpAction) => void
  onFrame?: (action: FrameAction) => void
}

/** A call type's icon: its code's, by kind where the site chose none. */
function callIcon(type: Pick<CallType, 'kind' | 'code'>): ReactNode {
  if (type.code === 'SAFETY') return <ShieldAlert />
  switch (type.kind) {
    case 'MATERIAL':
      return <Package />
    case 'QUALITY':
      return <ShieldCheck />
    case 'MACHINE':
    case 'MAINTENANCE':
      return <Wrench />
    case 'SUPERVISOR':
      return <Flag />
    default:
      return <HardHat />
  }
}

const STATUS_TONE: Readonly<Record<HelpCall['status'], FloorTone>> = { SENT: 'warning', SEEN: 'info', ON_THE_WAY: 'info', SOLVED: 'success', CANCELLED: 'neutral' }

/** A person the card may name, or "the office" for an office colleague (the floor reads no user table). */
const whoWords = (who: Who, t: Translate): string => who.name ?? t(who.office ? 'who.office' : 'who.someone')

function refusalOf(t: Translate, refusal: Refusal | TaskProblem | null | undefined): { message: string; fix: string | null } | null {
  if (!refusal) return null
  const code = 'code' in refusal ? refusal.code : ''
  if (isKnownRefusal(code)) return { message: t(`refusal.${code}.message`), fix: t(`refusal.${code}.fix`) }
  return 'message' in refusal && refusal.message ? { message: refusal.message, fix: null } : null
}

export function HelpView({ model, onAction, onFrame }: HelpViewProps) {
  const lang = useDataLanguage()
  const t = useT('floor-help')
  const tc = useT('floor-calls')
  const tm = useT('floor-machine')
  const photoWords = useFloorPhotoWords()
  const locale = useLocale()
  const send = (action: HelpAction) => onAction?.(action)
  const { step, station, online, number, unsent = null } = model
  const time = (value: string) => formatTime(value, { locale, timeZone: model.timeZone })
  const backAction = { label: t('action.back'), icon: <ArrowLeft />, onPress: () => send({ type: 'back' }), variant: 'quiet' as const }
  let actions: FloorActions | null = null
  let body: ReactNode = null
  const HURT = HURT_TILE.type.code
  const aboutHurt = (typeId: string) => typeId === HURT || station?.tiles.find((tile) => isOf(typeId, tile.type))?.type.code === HURT
  // The number to call stands on every step: said by the card of a person hurt and by a call that is not sent yet, else in a line of its own.
  const nobody = step.kind === 'problem' && (step.problem.kind === 'offline' || step.problem.kind === 'unavailable')
  const saysNumber = unsent !== null || nobody || (step.kind === 'call' && station?.open.find((entry) => entry.id === step.callId)?.type.code === HURT)
  const urgent = step.kind === 'problem' || (step.kind === 'queued' && (aboutHurt(step.typeId) || !online || step.ticks === 'refused'))

  // The red button stands in every step: first while the page still waits for something or failed, else under what the step is for. The
  // pictures and the page without a network bring their own; where this person's call is out or was closed, its card has it: "Call again".
  const hurtOut = saysNumber && !nobody
  const justClosed = step.kind === 'call' && station?.closedHurt?.id === step.callId && station.closedHurt.by !== 'YOU'
  const red = step.kind === 'tiles' || nobody || hurtOut || justClosed ? null : step.kind === 'loading' || step.kind === 'problem' ? ('first' as const) : ('last' as const)

  switch (step.kind) {
    case 'loading':
      body = <FloorState tone="info" icon={<Users />} title={t('loading')} busy />
      break

    case 'tiles': {
      const here = station?.station ?? null
      const offer = helpOffer(types(station), { onBasket: false, machines: (model.machines ?? []).length > 0, baskets: model.baskets === true })
      // A call for a person hurt that waits on this device says so on its own button.
      const hurtType = types(station).find((type) => type.code === HURT_TILE.type.code) ?? HURT_TILE.type
      const stateOf = (typeId: string): string | null => {
        const open = station?.tiles.find((tile) => tile.type.id === typeId)?.open
        return open ? t(`status.${open.status}`) : model.queued.some((call) => call.typeId === typeId) ? t('tiles.waiting') : null
      }
      body = (
        <div className="fw-floor-stack">
          {model.asOf ? <TaskLine tone="warning" icon={<WifiOff />}>{t('asOf', { time: time(model.asOf) })}</TaskLine> : null}
          {!online ? <TaskLine tone="warning" icon={<WifiOff />} alert>{t('offline')}</TaskLine> : null}
          <section className="fw-floor-section" aria-labelledby="fw-hp-types">
            <h2 id="fw-hp-types" className="fw-floor-subtitle">
              {t('six.title')}
            </h2>
            <SixPictures
              six={offer.six}
              more={offer.more.map((type) => ({ typeId: type.id, name: callWords(type, lang), english: lang === 'ur' ? callWords(type, 'en') : null, icon: callIcon(type), state: stateOf(type.id) }))}
              stateOf={stateOf}
              hurtState={model.queued.some((call) => isOf(call.typeId, hurtType)) ? tc('notSent.title') : null}
              onHurt={() => send({ type: 'hurt' })}
              onDanger={() => send({ type: 'danger' })}
              onPicture={(tile) => send({ type: 'picture', tile })}
              onMore={(typeId) => send({ type: 'tile', typeId })}
              onBasket={offer.aboutBasket ? () => send({ type: 'basket' }) : undefined}
            />
          </section>
          {!here && !station?.place ? <TaskLine tone="info" icon={<MapPin />}>{t('tiles.placeAfter')}</TaskLine> : null}
          {(model.loose ?? []).length > 0 ? (
            <FloorList label={t('tiles.stillOpen')}>
              {model.loose!.map((call) => (
                <FloorListRow key={call.id} icon={callIcon(call.type)} title={t('tiles.sentAt', { type: callWords(call.type, lang), time: time(call.sentAt) })} meta={t(`status.${call.status}`)} onPress={() => send({ type: 'call', callId: call.id })} />
              ))}
            </FloorList>
          ) : null}
        </div>
      )
      break
    }

    case 'machines': {
      const rows = model.machines ?? []
      body = (
        <div className="fw-floor-stack">
          {!online ? <TaskLine tone="warning" icon={<WifiOff />} alert>{t('offline')}</TaskLine> : null}
          <section className="fw-floor-section" aria-labelledby="fw-hp-machines">
            <h2 id="fw-hp-machines" className="fw-floor-subtitle">
              {t('machines.title')}
            </h2>
            <FloorButton size="lg" variant="secondary" block icon={<ScanLine />} onClick={() => send({ type: 'scanTag' })}>
              {t('machines.scan')}
            </FloorButton>
            <FloorList label={station?.station ? t('machines.at', { station: station.station.name }) : t('machines.title')}>
              {rows.map((machine) => (
                <FloorListRow
                  key={machine.id}
                  icon={<Wrench />}
                  title={`${machine.assetNumber} · ${labelOf(machine.class, lang, 'CLASS')}`}
                  meta={t(machine.openRequests + machine.openJobs > 0 ? 'machines.state.known' : machine.status === 'RUNNING' ? 'machines.state.runs' : 'machines.state.down')}
                  onPress={() => send({ type: 'stopped', machineId: machine.id })}
                />
              ))}
            </FloorList>
            {types(station).some((type) => type.code === 'MACHINE' || type.code === 'MAINTENANCE') ? (
              <FloorButton size="lg" variant="quiet" block icon={<HardHat />} onClick={() => send({ type: 'noMachine' })}>
                {t('machines.other')}
              </FloorButton>
            ) : null}
          </section>
        </div>
      )
      actions = [backAction]
      break
    }

    case 'machine': {
      const refused = step.ticks === 'refused'
      const done = step.works === 'done'
      body = (
        <FloorState
          tone={refused ? 'danger' : done ? 'success' : step.ticks === 'recorded' ? 'success' : online ? 'info' : 'warning'}
          icon={refused ? <CircleAlert /> : done || step.ticks === 'recorded' ? <Check /> : online ? <Wrench /> : <WifiOff />}
          title={refused ? t('machines.refused') : t(done ? 'machines.worksDone' : step.ticks === 'recorded' ? 'machines.told' : 'machines.notYet', { machine: step.name })}
          alert={refused}
        >
          {done ? null : (
            <p className="fw-hp-ticks">
              <Ticks state={step.ticks} />
            </p>
          )}
          <p className="fw-floor-state-text">{refused ? (step.refusal?.message ?? t('queued.refusedFix')) : done ? null : t(step.ticks === 'recorded' ? 'machines.toldBody' : online ? 'machines.sending' : 'machines.savedBody')}</p>
          {step.works === 'failed' ? (
            <TaskLine tone="danger" icon={<CircleAlert />} alert>
              {t('machines.worksFailed')}
            </TaskLine>
          ) : null}
          {step.requestId && !done ? (
            <FloorButton size="lg" variant="secondary" icon={<ClipboardPen />} onClick={() => send({ type: 'machine' })}>
              {t('machines.follow')}
            </FloorButton>
          ) : null}
        </FloorState>
      )
      const again = { label: t('action.tiles'), icon: <ArrowLeft />, variant: 'secondary' as const, onPress: () => send({ type: 'back' }) }
      actions = step.requestId && !done ? [again, { label: t('machines.works'), icon: <Check />, variant: 'success', heldReason: step.works === 'busy' ? t('queued.sending') : null, onPress: () => send({ type: 'worksAgain' }) }] : [again]
      break
    }

    case 'media':
      body = (
        <div className="fw-floor-stack">
          {step.failed ? (
            <TaskLine tone="danger" icon={<CircleAlert />} alert>
              {t('media.failed')}
            </TaskLine>
          ) : null}
          {step.busy ? (
            <FloorState tone="info" icon={step.media === 'PHOTO' ? <Camera /> : <Mic />} title={t('media.sending')} busy />
          ) : (
            <CaptureStep kind={step.media} title={t(step.media === 'PHOTO' ? 'media.photo' : 'media.voice')} t={tm} photoWords={photoWords} onPhoto={(blob) => send({ type: 'captured', blob })} onVoice={(blob) => send({ type: 'captured', blob })} onCancel={() => send({ type: 'back' })} />
          )}
        </div>
      )
      break

    case 'call': {
      const call = station?.open.find((entry) => entry.id === step.callId) ?? null
      if (!call) {
        const closed = station?.closedHurt?.id === step.callId && station.closedHurt.by !== 'YOU' ? station.closedHurt.by : null
        body = closed ? <ClosedHurt by={closed} label={t('hurt')} onPress={() => send({ type: 'tile', typeId: HURT_TILE.type.id })} /> : <FloorState tone="success" icon={<Check />} title={t('call.gone')} />
        actions = [{ label: t('action.tiles'), icon: <ArrowLeft />, onPress: () => send({ type: 'back' }) }]
        break
      }
      body = <CallCard call={call} step={step} asOf={model.asOf} online={online} number={number} stoodAt={station?.stoodAt ?? null} departments={model.departments ?? []} send={send} t={t} locale={locale} time={time} />
      // "By mistake" is one press while nobody comes. A person hurt is never silenced by one press: it asks first.
      actions = [backAction, { label: t('action.mistake'), icon: <X />, variant: 'secondary', onPress: () => send({ type: comingOf(call) || call.type.code === HURT_TILE.type.code ? 'askCancel' : 'cancel' }) }, { label: t('action.solved'), icon: <Check />, variant: 'success', onPress: () => send({ type: 'solved' }) }]
      break
    }

    case 'queued': {
      const type = station?.tiles.find((tile) => isOf(step.typeId, tile.type))?.type
      const words = type ? callWords(type, lang) : t('card.kind')
      const refused = step.ticks === 'refused'
      // A person hurt: until the office has it nobody knows of the call.
      const hurt = isOf(step.typeId, type ?? HURT_TILE.type) && (type ?? HURT_TILE.type).code === HURT_TILE.type.code
      body = hurt && unsent !== null ? null : refused ? (
        <FloorState tone="danger" icon={<CircleAlert />} title={refusalOf(t, step.refusal)?.message ?? t('queued.refused')} alert>
          <p className="fw-floor-card-code">{words}</p>
          <p className="fw-floor-state-text">{refusalOf(t, step.refusal)?.fix ?? t('queued.refusedFix')}</p>
        </FloorState>
      ) : (
        <FloorState tone={online ? 'info' : 'warning'} icon={online ? <Users /> : <WifiOff />} title={hurt ? t('queued.recorded') : t('queued.title', { type: words })} alert={!online}>
          <p className="fw-hp-ticks">
            <Ticks state={step.ticks} />
          </p>
          <p className="fw-floor-state-text">{hurt ? words : step.ticks === 'recorded' ? t('queued.recorded') : online ? t('queued.sending') : t('queued.offline')}</p>
        </FloorState>
      )
      actions = [{ label: t('action.tiles'), icon: <ArrowLeft />, variant: 'secondary', onPress: () => send({ type: 'back' }) }]
      break
    }

    case 'details': {
      const call = station?.open.find((entry) => entry.id === step.callId) ?? null
      const heldKey = detailsHeld(step.words, online, step.ask, Boolean(call?.note))
      const refusal = step.problem?.kind === 'refused' ? refusalOf(t, step.problem) : null
      const failed = refusal ? <TaskLine tone="danger" icon={<CircleAlert />} alert>{refusal.message}</TaskLine> : step.problem ? <TaskLine tone="danger" icon={<CircleAlert />} alert>{t('details.failed')}</TaskLine> : null
      const sendAction = { label: t('details.send'), icon: <MessageSquarePlus />, heldReason: heldKey ? t(`held.details.${heldKey}`) : null, onPress: () => send({ type: 'sendDetails' }) }
      if (step.ask?.stage === 'reason') {
        body = <AskReason ask={step.ask} send={send} t={t} locale={locale} failed={failed} />
        actions = [backAction]
        break
      }
      if (step.ask?.stage === 'quantity') {
        const held = qtyHeldReason(step.ask.quantity, QUANTITY_BOUNDS, quantityWords(t))
        body = <AskQuantity ask={step.ask} send={send} t={t} locale={locale} failed={failed} />
        actions = [backAction, { label: t('action.addWords'), icon: <MessageSquarePlus />, variant: 'secondary', onPress: () => send({ type: 'addWords' }) }, { ...sendAction, heldReason: step.ask.quantity === null ? sendAction.heldReason : (held ?? sendAction.heldReason) }]
        break
      }
      body = (
        <div className="fw-floor-stack">
          <section className="fw-floor-section" aria-labelledby="fw-hp-details">
            <h2 id="fw-hp-details" className="fw-floor-subtitle">
              {t('details.title')}
            </h2>
            <p className="fw-floor-muted">{t('details.lead')}</p>
            <Field label={t('details.words')} htmlFor="fw-hp-words">
              <Textarea id="fw-hp-words" value={step.words} rows={3} limit={NOTE_MAX} maxLength={NOTE_MAX} onChange={(event) => send({ type: 'words', text: event.target.value })} />
            </Field>
          </section>
          <FloorButton size="lg" variant="secondary" icon={<Camera />} heldReason={t('held.photo')} onClick={() => undefined}>
            {t('details.photo')}
          </FloorButton>
          {!online ? <TaskLine tone="warning" icon={<WifiOff />}>{t('held.detailsOffline')}</TaskLine> : null}
          {failed}
        </div>
      )
      actions = [backAction, sendAction]
      break
    }

    case 'closed': {
      const refused = step.ticks === 'refused'
      body = refused ? (
        <FloorState tone="danger" icon={<CircleAlert />} title={refusalOf(t, step.refusal)?.message ?? t('queued.refused')} alert>
          <p className="fw-floor-state-text">{refusalOf(t, step.refusal)?.fix ?? t('queued.refusedFix')}</p>
        </FloorState>
      ) : (
        <FloorState tone={step.what === 'SOLVED' ? 'success' : 'info'} icon={<Check />} title={t(`closed.${step.what}`, { type: step.type })}>
          <p className="fw-hp-ticks">
            <Ticks state={step.ticks} />
          </p>
        </FloorState>
      )
      actions = [{ label: t('action.tiles'), icon: <ArrowLeft />, variant: 'secondary', onPress: () => send({ type: 'back' }) }, { label: t('action.home'), icon: <House />, onPress: () => send({ type: 'home' }) }]
      break
    }

    case 'problem':
      // No answer and nothing kept: nobody can be called from here now, so the words say what to do in the hall.
      if (nobody) {
        body = (
          <FloorState tone="danger" icon={<WifiOff />} title={t('noNetwork.title')} alert>
            <p className="fw-floor-state-text">{t('noNetwork.body')}</p>
            <NumberLine number={number} />
            <HurtButton low onPress={() => send({ type: 'hurt' })} />
          </FloorState>
        )
        actions = [{ label: t('action.home'), icon: <House />, variant: 'secondary', onPress: () => send({ type: 'home' }) }, { label: t('action.again'), icon: <RotateCw />, onPress: () => send({ type: 'again' }) }]
        break
      }
      body = <ProblemState problem={step.problem} words={(code) => (isKnownRefusal(code) ? { message: t(`refusal.${code}.message`), fix: t(`refusal.${code}.fix`) } : null)} />
      actions = [{ label: t('action.home'), icon: <House />, onPress: () => send({ type: 'home' }) }]
      break
  }

  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} actions={actions ? <FloorActionBar actions={actions} label={t('title')} /> : undefined}>
      {/* A call to the colleagues never stands in for the ambulance: first where nobody can be called or the call is for a person hurt. */}
      <div className="fw-floor-stack">
        {unsent === null ? null : <NotSentYet number={number} ticks={unsent} />}
        {red === 'first' ? <HurtButton onPress={() => send({ type: 'hurt' })} /> : null}
        {urgent && !saysNumber ? <EmergencyLine number={number} /> : null}
        {body}
        {red === 'last' ? <HurtButton low onPress={() => send({ type: 'hurt' })} /> : null}
        {urgent || saysNumber ? null : <EmergencyLine number={number} />}
      </div>
    </FloorFrameView>
  )
}

const types = (station: HelpStation | null): readonly CallType[] => (station?.tiles ?? []).map((tile) => tile.type)

const quantityWords = (t: Translate) => ({ emptyLabel: t('ask.quantity.empty'), rangeLabel: () => t('ask.quantity.range') })

/** A material call: why? One tap on a tile moves on. */
function AskReason({ ask, send, t, locale, failed }: { ask: AskDraft; send: (action: HelpAction) => void; t: Translate; locale: Locale; failed: ReactNode }) {
  const lang = useDataLanguage()
  const words = useReasonWords()
  const tiles: ReasonTile[] = tilesOf(askReasons(), lang).map((tile) => ({ id: tile.id, label: tile.label, icon: glyphOf(tile.icon), tone: tile.tone }))
  return (
    <div className="fw-floor-stack">
      <section className="fw-floor-section" aria-labelledby="fw-hp-ask">
        <h2 id="fw-hp-ask" className="fw-floor-subtitle">
          {t('ask.reason.title')}
        </h2>
        <ReasonGrid label={t('ask.reason.title')} hideLabel reasons={tiles} value={ask.reason} onChange={(code) => send({ type: 'reason', code: code as MaterialReason })} words={words} locale={INTL_LOCALE[locale]} />
      </section>
      {failed}
    </div>
  )
}

/** A material call: how much? No unit: the tile and the call's words say of what. */
function AskQuantity({ ask, send, t, locale, failed }: { ask: AskDraft; send: (action: HelpAction) => void; t: Translate; locale: Locale; failed: ReactNode }) {
  const lang = useDataLanguage()
  return (
    <div className="fw-floor-stack">
      <section className="fw-floor-section" aria-labelledby="fw-hp-ask">
        <h2 id="fw-hp-ask" className="fw-floor-subtitle">
          {t('ask.quantity.title')}
        </h2>
        {ask.reason ? <p className="fw-floor-muted">{callAskWords({ reasonCode: ask.reason, requestedQuantity: null }, locale, lang)}</p> : null}
        <QuantityPad
          label={t('ask.quantity.label')}
          hideLabel
          value={ask.quantity}
          onChange={(value) => send({ type: 'quantity', value })}
          {...QUANTITY_BOUNDS}
          decrementLabel={t('ask.quantity.less')}
          incrementLabel={t('ask.quantity.more')}
          clearLabel={t('ask.quantity.clear')}
          backLabel={t('ask.quantity.back')}
          emptyLabel={t('ask.quantity.empty')}
          rangeLabel={() => t('ask.quantity.range')}
          decimalSeparator={locale === 'it' ? ',' : '.'}
        />
      </section>
      {failed}
    </div>
  )
}

/** Where are you? The call is out already: one tap on a department adds the place to it. Never in the way of the call. */
export function WhereAreYou({ departments, last = null, placing, online, send, t }: { departments: readonly Department[]; /** Where they stood last and have not said today: asked first, never taken for granted. */ last?: string | null; placing: 'busy' | 'failed' | null; online: boolean; send: (action: { readonly type: 'place'; readonly departmentId: string }) => void; t: Translate }) {
  const tiles = departments.filter((department) => department.id && !department.closed)
  if (tiles.length === 0) return <TaskLine tone="warning" icon={<MapPin />}>{t('place.inWords')}</TaskLine>
  const still = tiles.find((department) => department.id === last) ?? null
  const held = !online ? t('place.offline') : placing === 'busy' ? t('queued.sending') : null
  return (
    <section className="fw-floor-section fw-hp-where" aria-labelledby="fw-hp-place">
      <h2 id="fw-hp-place" className="fw-floor-subtitle">
        {still ? t('place.still', { name: still.name }) : t('place.title')}
      </h2>
      <p className="fw-floor-muted">{t('place.lead')}</p>
      {still ? (
        <>
          <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={held} onClick={() => send({ type: 'place', departmentId: still.id! })}>
            {t('place.yes', { name: still.shortName })}
          </FloorButton>
          <p className="fw-floor-muted">{t('place.other')}</p>
        </>
      ) : null}
      <FloorTileGrid label={t('place.title')} columns={3}>
        {tiles
          .filter((department) => department !== still)
          .map((department) => {
            const Icon = departmentIconOf(department.icon)
            return <FloorTile key={department.id} icon={Icon ? <Icon /> : <MapPin />} label={department.shortName} heldReason={held} onPress={() => send({ type: 'place', departmentId: department.id! })} />
          })}
      </FloorTileGrid>
      {!online ? <TaskLine tone="warning" icon={<WifiOff />}>{t('place.offline')}</TaskLine> : null}
      {placing === 'failed' ? <TaskLine tone="danger" icon={<CircleAlert />} alert>{t('place.failed')}</TaskLine> : null}
    </section>
  )
}

/** Your call and Who is coming; the follow-up of its type; Cancel this call? */
function CallCard({ call, step, asOf, online, number, stoodAt, departments, send, t, locale, time }: { call: HelpCall; step: Extract<HelpStep, { kind: 'call' }>; asOf: string | null; online: boolean; number: string | null; stoodAt: string | null; departments: readonly Department[]; send: (action: HelpAction) => void; t: Translate; locale: Locale; time: (value: string) => string }) {
  const lang = useDataLanguage()
  const ds = useDsWords()
  const tc = useT('floor-calls')
  const coming = comingOf(call)
  const name = coming ? whoWords(coming.who, t) : null
  const follow = followUpOf(call.type)
  const asked = callAskWords(call, locale, lang)
  return (
    <div className="fw-floor-stack">
      {/* What a waiting person looks for stands over the card: who has it (or that nobody has), then the one question. */}
      <ComingLines comers={call.comers ?? []} />
      <HeardLine call={{ status: call.status, heard: call.heard, seenBy: call.coming?.step === 'SEEN' ? (call.coming.by?.name ?? null) : null }} />
      {call.type.code === HURT_TILE.type.code ? <NumberLine number={number} /> : null}
      {step.done ? <TaskLine tone="success" icon={<Check />}>{t(step.done === 'ask' ? 'ask.done' : step.done === 'place' ? 'place.done' : step.done === 'media' ? 'media.done' : 'details.done')}</TaskLine> : null}
      {asksPlace(call) ? <WhereAreYou departments={departments} last={stoodAt} placing={step.placing ?? null} online={online} send={send} t={t} /> : null}
      <FloorCard
        icon={callIcon(call.type)}
        kind={t('card.kind')}
        code={callWords(call.type, lang)}
        status={{ label: t(`status.${call.status}`), tone: STATUS_TONE[call.status] }}
        facts={[
          call.saidPlace
            ? { id: 'station', label: t('fact.place'), value: call.saidPlace.name ?? t('place.notSaid') }
            : { id: 'station', label: t('fact.station'), value: `${call.station.code} · ${call.station.name}` },
          ...(asked ? [{ id: 'asked', label: t('fact.asked'), value: asked }] : []),
          { id: 'sent', label: t('fact.sent'), value: time(call.sentAt) },
          { id: 'who', label: t('fact.who'), value: coming ? [name, coming.team, t(`status.${coming.step}`)].filter(Boolean).join(' · ') : t('fact.nobody') },
        ]}
        asOf={asOf}
        formatTime={time}
        labels={ds.floorCard}
      >
        <div className="fw-hp-elapsed">
          <FloorElapsed since={call.sentAt} label={t('card.elapsed')} warnAfterMs={WARN_AFTER_MS} dangerAfterMs={DANGER_AFTER_MS} size="lg" labels={ds.floorElapsed} />
        </div>
      </FloorCard>
      {call.note ? <p className="fw-hp-note">{call.note}</p> : null}
      <section className="fw-floor-section" aria-labelledby="fw-hp-progress">
        <h2 id="fw-hp-progress" className="fw-floor-subtitle">
          {t('progress.title')}
        </h2>
        <Timeline
          className="fw-hp-progress"
          label={t('progress.title')}
          steps={progressOf(call).map((row) => ({
            key: row.step,
            label: t(`progress.${row.step}`),
            tone: row.at ? 'success' : 'neutral',
            at: row.at,
            detail: row.by ? whoWords(row.by, t) : undefined,
          }))}
        />
      </section>
      <div className="fw-hp-more">
        {call.type.code === HURT_TILE.type.code ? (
          <FloorButton size="lg" variant="danger" icon={<BellRing />} onClick={() => send({ type: 'tile', typeId: call.type.id })}>
            {tc('callAgain')}
          </FloorButton>
        ) : null}
        <FloorButton size="lg" variant="secondary" icon={<Camera />} heldReason={online ? null : t('media.held')} onClick={() => send({ type: 'media', media: 'PHOTO' })}>
          {t('action.photo')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" icon={<Mic />} heldReason={online ? null : t('media.held')} onClick={() => send({ type: 'media', media: 'AUDIO' })}>
          {t('action.voice')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" icon={<MessageSquarePlus />} heldReason={online ? null : t('held.detailsOffline')} onClick={() => send({ type: 'details' })}>
          {t('action.details')}
        </FloorButton>
        {follow === 'machine' ? (
          <FloorButton size="lg" variant="secondary" icon={<ClipboardPen />} onClick={() => send({ type: 'machine' })}>
            {t('action.machine')}
          </FloorButton>
        ) : follow === 'incident' ? (
          <FloorButton size="lg" variant="secondary" icon={<TriangleAlert />} onClick={() => send({ type: 'incident' })}>
            {t('action.incident')}
          </FloorButton>
        ) : null}
      </div>
      <HelpedWindow open={Boolean(step.solving)} onHelped={() => send({ type: 'solved' })} onNotYet={() => send({ type: 'keep' })} />
      <Modal open={Boolean(step.cancelling)} onClose={() => send({ type: 'keep' })} title={t('cancel.title')} size="sm" className="fw-floor-dialog">
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">{coming ? t('cancel.coming', { name: name ?? '' }) : t('cancel.nobody')}</p>
          <div className="fw-floor-dialog-actions">
            <FloorButton size="lg" variant="danger" icon={<X />} onClick={() => send({ type: 'cancel' })}>
              {t('cancel.confirm')}
            </FloorButton>
            <FloorButton size="lg" variant="primary" icon={<Check />} autoFocus onClick={() => send({ type: 'keep' })}>
              {t('cancel.keep')}
            </FloorButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
