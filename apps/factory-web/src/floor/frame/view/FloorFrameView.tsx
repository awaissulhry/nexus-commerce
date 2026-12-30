'use client'

import { useEffect, type ReactNode } from 'react'
import { Clock, CloudOff, House, LogOut, ScanLine, ShieldAlert, UserPlus, UserRound, Users, X } from 'lucide-react'
import { FloorButton, FloorFrame, FloorHeader, FloorHelpButton, IdleOverlay, OfflineBanner, OperatorChip } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { Modal } from '../../../lib/i18n/ds-parts'
import { FLOOR_LOCALE_NAMES, LOCALES, type FloorLocale } from '../../../lib/i18n/locales'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { CrewView } from '../../api'
import { floorTime } from '../../format'
import { useFloorDeviceSettings } from '../../me/settings'
import { CrewStrip } from '../../sign-in/view/CrewStrip'
import { UndoBar, type UndoBarModel } from '../../basket/undo/view/UndoBar'
import type { UsedState } from '../../basket/used/store'
import { UsedCard, type UsedAct } from '../../basket/used/view/UsedCard'
import { departmentToneClass } from '../../../lib/department/model'
// owr-s5-25 step 7: the no-network line in the foot (BASE's part, owr-b-32) and where the DS card still stands.
import { FloorDeviceContext, FloorOfflineLine, type FloorDeviceWord } from '../../../lib/floor-offline/FloorOfflineLine'
import { topCardShows } from '../offline'
import { CallsHere } from '../CallsHere'
import { headDepartmentOf, phoneHead, usePhoneHead } from '../phone-head'
import type { PhoneNav, PhonePage } from '../phone-nav'
import type { OpenedCall } from '../../alarm/api'
import { isTheBigOne } from '../../alarm/model'
import type { AloneNotice } from '../../alarm/use-alone'
import { AloneNoticeCard } from '../../alarm/view/AloneNoticeCard'
import { AskCard } from '../../alarm/view/AskCard'
import { NumberLine } from '../../calls/view/NumberLine'
import type { PressesSnapshot } from '../../warehouse/waiting-press'
import { WaitingLines } from '../../warehouse/view/WaitingLines'
import { UnsentLines, type UnsentShown } from '../../tasks/incident/view/UnsentLines'
import type { LostByLeaving } from '../../leave-page'
import { TASK_ROUTES } from '../../tasks/routes'
import { PhotosLine } from '../../tasks/returns-in/view/PhotosLine'
import type { PhotosHere } from '../../tasks/returns-in/waiting-photos'
import { OpenedLine } from '../../alarm/view/OpenedLine'
import type { CallForMe, OwnClosed, OwnHurt } from '../../calls/api'
import { waitingOf, type Cards, type CardWord, type SentAnswers } from '../../calls/model'
import type { TickState } from '../../tasks/shared/view/TaskParts'
import type { DeviceHurt } from '../../calls/use-device-hurt'
import type { CallsStripProps } from '../../calls/view/CallsStrip'
import { DeviceHurtCard } from '../../calls/view/DeviceHurtCard'
import { DeviceHurtSaid } from '../../calls/view/DeviceHurtSaid'
import { HurtHere, type HurtHereModel } from '../../calls/view/HurtHere'
import { OwnHurtLines } from '../../calls/view/OwnHurtLines'
import { PhoneBar, PhoneHead, PhoneTabs } from './PhoneBars'
import { EmergencyLine } from './EmergencyLine'
import '../../floor.css'
import '../../texts.css'
import { useDoorMark } from '../../../lib/door-mark/DoorMark'
import '../../sign-in/view/pin-step.css'

/**
 * SCR-022 — the floor frame of every floor screen (design 02-sections-floor "The floor frame"; anatomy 2.7): the
 * header (Home on every screen but Home · the operator chip, which opens the operator menu · the screen's title and
 * the station · language before a sign-in · Help), the offline banner (online or offline, the person's actions waiting on
 * this tablet as a big number, the refused ones in red, the last send's time, "Open queue": the offline queue, B-W0-30) —
 * owr-s5-25 step 7: no network is ONE line in the foot (lib/floor-offline, as the design's fNet); the DS card stays only for refused
 * actions and the queue page's "Everything is recorded" (frame/offline.ts),
 * the one job, the big action bar, and the idle overlay above all. No rail, no
 * Pages button, no palette. Pop-ups: the operator menu, Help, and the language before a sign-in (frame.operator-menu,
 * frame.help, signin.language); nothing else covers the job.
 *
 * owb-fl-lm1 (look match; P/floor.js floorApp): on a PHONE page of the basket world (`phone`), the head is the prototype's ONE bar in
 * the department's colour (Back · the department pill · Help · the person's letters and team), the PC tab row sits under it
 * and the bottom bar under the screen's own actions (frame/phone-nav.ts says which pages). A tablet keeps the header above.
 */

export interface FrameModel {
  /** The signed-in operator; null before a sign-in (enrolment, sign-in). */
  operator: { name: string } | null
  /** The device's station (null: none) and site, for the title line. */
  station: { name: string | null; site: string } | null
  /** The screen's title, a `floor` message key. */
  titleKey: string
  /** owb-fl5: a title already in words (a basket's number), in place of `titleKey`'s. */
  title?: string
  /** owb-fl7: the floor language spoken now (Urdu where the site offers it); absent: the page's. */
  locale?: FloorLocale
  /** owb-fl7: the languages the picker offers (the site's floor languages); absent: Italian and English. */
  locales?: readonly FloorLocale[]
  /** owb-fl6: the Undo bar of this person's last move or give (null: none); in the foot, above the screen's actions. */
  undo?: UndoBarModel | null
  /** "All used?" of the basket this person just cut (null: nothing asked), over the Undo bar. */
  used?: UsedState | null
  /** It stands as the page's first card (a phone), not at the foot. */
  usedInPage?: boolean
  online: boolean
  /**
   * owr-a-gh5 (glitch hunt 2026-12-07, row A10): the network is there but the office is out of reach — the queue's last send got no
   * answer (the server or its tunnel down). The foot's "No network" line shows then too (the work IS saved on the phone).
   */
  unreachable?: boolean
  /** The person's actions saved on this tablet and not yet recorded by the office (floor/shell/banner.ts). */
  pending: number
  /**
   * Fix round 21 Dec (FR-4, R3 #11): what this device is, from its own mode and kind (floorDeviceOf) — the no-network line says "this
   * phone", "this tablet" or "this device". Left out: "this device" (true anywhere). Never `phone` below: a station's tablet draws it too.
   */
  device?: FloorDeviceWord
  /** The person's actions the office refused. */
  refused?: number
  /** B-W2b-F6: a move this tablet could not make without the network: the screen stays, and says so. */
  moveHeld?: boolean
  /** With it, or after it when the page was Help: the number and the red button, right here (calls/view/HurtHere). */
  hurtHere?: HurtHereModel | null
  /** On Home, once: may this phone ring when its person called for help and nobody comes (floor/alarm/use-ask.tsx). */
  asksAlarm?: boolean
  /** Before the PIN, when a touched notice asked for the page of the accident: the number to call, first of all. */
  numberFirst?: { readonly number: string | null } | null
  /** The server's last answer to a send (an instant): "Last sent 10:42". */
  lastSentAt?: string | null
  /** The banner offers "Open queue" (every screen but the queue's own). */
  queueButton?: boolean
  /** Keep a quiet "Everything is recorded" line when nothing waits (the queue's own screen). */
  showSynced?: boolean
  /** The Home button (every screen but Home, when someone is signed in). */
  showHome?: boolean
  /** Before a sign-in: the language buttons (the screen's language, for this screen only). */
  showLanguage?: boolean
  /** A person is known and types a PIN: every key must stand on the screen, so the frame's own words step aside (sign-in/view/pin-step.css). */
  pad?: boolean
  menuOpen?: boolean
  helpOpen?: boolean
  languageOpen?: boolean
  /** B-W2b-67: the crew strip (null, or left out: one person on the tablet, hidden). */
  crew?: CrewView | null
  /** owr-s5-ov-c3b-web (C23): the person signed in is a team leader here (floor.lead): a full crew's Add a person does not wait. */
  crewLead?: boolean
  /** B-W2b-67: the operator menu's own lines: Clock in & out, Add a person, Everyone signs out. */
  menu?: { clock: boolean; /** B-W2b-68: My day, for every home it has no tile on. */ myday?: boolean; addPerson: boolean; crew: boolean; /** The crew's limit when it is full: Add a person waits, and says why. */ full?: number | null }
  /** `leaves`: what the sign-out leaves behind until this person signs in here again (tasks/incident/unsent.ts). */
  idle?: { warning: boolean; secondsLeft: number; leaves?: LostByLeaving | null }
  /** owb-fl-lm1: the phone's floor frame (a PHONE of the basket world): its pages, and whose head it is (the worker's id). */
  phone?: { readonly nav: PhoneNav; readonly person: string } | null
  /** Nobody is signed in, and the notice of a call was touched on this phone: the call, before the PIN (floor/alarm). */
  /** Nobody is signed in, and so much of what was done here still waits for its person. `own`: the phone of one person. */
  leftHere?: { readonly count: number; readonly own: boolean; /** One of them goes only when its page is opened (warehouse/waiting-press.ts). */ readonly opens?: boolean } | null
  /** The presses of the warehouse that nobody answered yet, on every page but their own (warehouse/waiting-press.ts). */
  presses?: PressesSnapshot | null
  /** The report of an accident that the office has not got whole (tasks/incident/unsent.ts). */
  unsent?: UnsentShown | null
  /** The photos of a return that the office has not got, on every page but its own (tasks/returns-in/waiting-photos.ts). */
  returnPhotos?: PhotosHere | null
  /** A page about help. */
  helpFirst?: boolean
  aloneNotice?: { readonly notice: AloneNotice; readonly number: string } | null
  /** Nobody is signed in: the red button of the device alone, and how its call stands (floor/calls). */
  deviceHurt?: { readonly hurt: DeviceHurt; readonly number: string | null } | null
  /** The open calls the person signed in here hears: first on every page (floor/calls). Left out: they answer none. */
  calls?: { readonly list: readonly CallForMe[]; readonly sent: SentAnswers; readonly cards: Cards; readonly number: string | null; readonly unsent: TickState | null; readonly onceMore?: string | null; /** Their own open calls for a person hurt; none on the page that shows the call itself. */ readonly own?: readonly OwnHurt[]; /** Their last one, closed by somebody else a moment ago. */ readonly ownClosed?: OwnClosed; readonly opened?: OpenedCall | null; readonly closeOpened?: () => void } | null
}

export type FrameAction =
  | { type: 'home' }
  | { type: 'menu'; open: boolean }
  | { type: 'help'; open: boolean }
  /** The red button where the page of Help could not open. */
  | { type: 'hurt-here'; another: boolean }
  /** The card that asks once if this phone may ring. */
  | { type: 'alarm-ask'; yes: boolean }
  | { type: 'language'; open: boolean }
  | { type: 'locale'; locale: FloorLocale }
  | { type: 'sign-out' }
  | { type: 'stay' }
  | { type: 'queue' }
  | { type: 'clock' }
  | { type: 'myday' }
  | { type: 'crew-add' }
  | { type: 'crew-chip'; workerId: string; name: string }
  | { type: 'crew-end' }
  /** owb-fl6: the Undo bar's Undo and its cross. */
  | { type: 'undo' }
  | { type: 'undo-close' }
  /** The card "All used?": yes, other numbers, its Undo, its cross. */
  | { type: 'used'; act: UsedAct }
  /** The count of the Done on the bar was wrong. */
  | { type: 'undo-correct'; scanId: string }
  /** Video build PR-12: the "Do it anyway" of the Undo's held give back — its reason (the same Undo goes again), and its Cancel. */
  | { type: 'undo-anyway'; override: OverrideInput }
  | { type: 'undo-anyway-close' }
  /** A press on the card of a call for me; its buttons were drawn; its basket's page. */
  | { type: 'call'; callId: string; word: CardWord }
  | { type: 'call-drawn'; callId: string }
  | { type: 'call-basket'; code: string }
  /** The line of their own call for a person hurt: it opens the call. */
  | { type: 'call-own'; callId: string }
  /** owb-fl-lm1: a page of the phone's bar or tab row; the head's Back. */
  | { type: 'open-press'; path: string }
  | { type: 'open-unsent'; id: string }
  | { type: 'nav'; page: PhonePage }
  | { type: 'back' }

export interface FloorFrameViewProps {
  frame: FrameModel
  onFrame?: (action: FrameAction) => void
  /** The bottom bar: a `FloorActionBar`. */
  actions?: ReactNode
  /** owb-fl5: a part after the operator chip (the phone's department pick: where am I). A phone page draws its own pill (owb-fl-lm1). */
  lead?: ReactNode
  children?: ReactNode
}

/** The frame of a page that shows this call for a person hurt of theirs itself: not said twice; their other ones are. */
export const saysOwnCall = (frame: FrameModel, callId: string | null): FrameModel =>
  frame.calls && callId !== null ? { ...frame, calls: { ...frame.calls, own: (frame.calls.own ?? []).filter((call) => call.id !== callId) } } : frame

export function FloorFrameView({ frame, onFrame, actions, lead, children }: FloorFrameViewProps) {
  useDoorMark('floor')
  const t = useT('floor')
  const page = useLocale()
  // owb-fl7: the floor's own language (Urdu reads Urdu words over English ones: the page's base is English then).
  const locale: FloorLocale = frame.locale ?? page
  const locales = frame.locales ?? LOCALES
  const send = (action: FrameAction) => onFrame?.(action)
  // owb-fl8: this phone's own settings (Floor › Me): Sound and vibration off → the confirm feedback is muted; Large words.
  const device = useFloorDeviceSettings()
  const title = frame.title ?? t(frame.titleKey)
  // owb-fl-lm1: the phone's head knows this person's department and team on every page (frame/phone-head.ts).
  const phone = frame.phone && frame.operator ? frame.phone : null
  const head = usePhoneHead(phone?.person ?? null)
  // N27: a team leader's All departments — the pill says so and the bar takes no department's colour.
  const all = phone ? head.allDepartments : false
  const warehouse = phone ? head.warehouse && !head.warehouseAsks : false
  const department = phone && !all && !warehouse ? headDepartmentOf(head, locale) : null
  // owb-fl6: ONE Undo bar at the foot of every floor page (design § 5zg), above the screen's own actions.
  // Somebody calls this person, or their own call for a person hurt has not reached the office: said on every page.
  const calls = frame.operator && frame.calls && (frame.calls.list.length > 0 || frame.calls.opened || frame.calls.unsent !== null || (frame.calls.own ?? []).length > 0 || (frame.calls.ownClosed ?? null) !== null) ? frame.calls : null
  const waiting = calls ? waitingOf(calls.list, calls.sent) : 0
  // A call that names nobody may be of who is signed in here, or of somebody before them on this device: the card with its buttons says it then,
  // and no line beside it. One call is said once.
  const listed = (id: string) => calls?.list.some((call) => call.id === id) ?? false
  const own = (calls?.own ?? []).filter((call) => !listed(call.id))
  const ownClosed = calls?.ownClosed && !listed(calls.ownClosed.id) ? calls.ownClosed : null
  const strip: CallsStripProps | null = calls && (calls.list.length > 0 || calls.unsent !== null) ? { calls: calls.list, sent: calls.sent, cards: calls.cards, onPress: (callId, word) => send({ type: 'call', callId, word }), onDrawn: (callId) => send({ type: 'call-drawn', callId }), onBasket: (code) => send({ type: 'call-basket', code }), number: calls.number, onceMore: calls.onceMore ?? null, unsent: calls.unsent } : null
  const undoBar = frame.undo ? (
    // The short line over the page would lie on "All used?", the page's first card on a phone; the bar itself says the same.
    <UndoBar model={frame.usedInPage && frame.used ? { ...frame.undo, at: null } : frame.undo} onUndo={() => send({ type: 'undo' })} onClose={() => send({ type: 'undo-close' })} onCorrect={(scanId) => send({ type: 'undo-correct', scanId })} onAnyway={(override) => send({ type: 'undo-anyway', override })} onAnywayClose={() => send({ type: 'undo-anyway-close' })} />
  ) : null
  const usedCard = frame.used ? <UsedCard used={frame.used} locale={locale} onAct={(act) => send({ type: 'used', act })} /> : null
  const usedAtFoot = frame.usedInPage ? null : usedCard
  const dock = undoBar || usedAtFoot || actions ? (
    <>
      {usedAtFoot}
      {undoBar}
      {actions}
    </>
  ) : null
  // owr-s5-25 step 7 (P floor.js:122 `fl-foot`: fNet() first): no network → ONE line first in the foot, the queue's count in its chip.
  // owr-a-gh5 (A10): the office out of reach counts as no network here too.
  const reachable = frame.online && !frame.unreachable
  const offline = frame.operator && !reachable ? <FloorOfflineLine online={reachable} waiting={frame.pending} device={frame.device ?? 'device'} /> : null
  // owb-fl-lm1: on a phone the bottom bar stands under the dock (the screen's actions), in the same sticky foot.
  const foot = phone ? (
    <>
      {offline}
      {dock ? <div className="fw-fdock">{dock}</div> : null}
      <PhoneBar nav={phone.nav} warehouse={warehouse} problems={head.problems} calls={waiting} onPage={(to) => send({ type: 'nav', page: to })} />
    </>
  ) : offline || dock ? (
    <>
      {offline}
      {dock}
    </>
  ) : null
  const where = frame.station ? (frame.station.name ? t('frame.where', { station: frame.station.name, site: frame.station.site }) : frame.station.site) : null
  // owr-s5-16 (look W-4): the page's "Skip to content" (the root layout's first link, drawn in the request's language) speaks the floor's
  // language, as every word of the page; the words it had come back when the floor frame leaves.
  const skipWords = t('frame.skip')
  // "Large words" reaches the windows too: they stand outside of the frame, so the page's root says it (../../floor.css).
  useEffect(() => {
    const root = document.documentElement
    root.toggleAttribute('data-floor-large', device.large)
    return () => root.removeAttribute('data-floor-large')
  }, [device.large])
  useEffect(() => {
    const link = document.querySelector<HTMLAnchorElement>('body > a.fw-skip')
    if (!link) return
    const before = link.textContent
    link.textContent = skipWords
    return () => {
      link.textContent = before
    }
  }, [skipWords])

  // The pad opens at its top, also after a long list of names that was scrolled down, and after a language was picked under it.
  const pad = Boolean(frame.pad)
  const toTheTop = () => {
    const place = document.getElementById('main-content')?.closest('.nds-floor-frame-main')
    if (place) place.scrollTop = 0
  }
  useEffect(() => {
    if (pad) toTheTop()
  }, [pad, locale])

  const start = frame.operator ? (
    <>
      {frame.showHome ? (
        <FloorButton size="sm" variant="secondary" icon={<House />} aria-label={t('frame.home')} className="fw-floor-home" onClick={() => send({ type: 'home' })}>
          {t('frame.home')}
        </FloorButton>
      ) : null}
      {/* The station is on the title line, under the screen's name: the chip says who. */}
      <OperatorChip
        name={frame.operator.name}
        label={t('frame.operatorLabel', { name: frame.operator.name })}
        expanded={Boolean(frame.menuOpen)}
        onPress={() => send({ type: 'menu', open: !frame.menuOpen })}
      />
      {lead}
    </>
  ) : (
    <span className="fw-floor-brand">
      <span className="fw-floor-mark" aria-hidden="true">
        F
      </span>
      <span className="fw-floor-brand-name">{t('brand')}</span>
    </span>
  )

  const hurtCard = (below: boolean) => (frame.deviceHurt ? <DeviceHurtCard hurt={frame.deviceHurt.hurt} number={frame.deviceHurt.number} locale={locale} online={reachable} below={below} /> : null)
  // Over a PIN pad the red button is the bar's Help: one tap opens the window with the button and the number, the next one calls. How the
  // call stands is said beside it.
  const end =
    frame.pad && frame.deviceHurt ? (
      <>
        <DeviceHurtSaid hurt={frame.deviceHurt.hurt} onOpen={() => send({ type: 'help', open: true })} />
        <FloorButton size="sm" variant="danger" data-help="true" icon={<ShieldAlert />} aria-haspopup="dialog" aria-expanded={Boolean(frame.helpOpen)} onClick={() => send({ type: 'help', open: true })}>
          {t('frame.help')}
        </FloorButton>
      </>
    ) : (
      <FloorHelpButton label={t('frame.help')} hasPopup="dialog" expanded={Boolean(frame.helpOpen)} onPress={() => send({ type: 'help', open: true })} />
    )
  // Nobody is signed in: the languages stand open on the screen, so a person who cannot read this one needs one tap.
  // Nothing that waits stands above the red button: on the pages about help, and where it stands because there is no network.
  const redFirst = Boolean(frame.helpFirst || frame.hurtHere)
  const waits = frame.pad ? null : (
    <>
      {frame.presses ? <WaitingLines waiting={frame.presses.waiting} arrived={frame.presses.arrived} onOpen={(path) => send({ type: 'open-press', path })} /> : null}
      {frame.returnPhotos ? <PhotosLine photos={frame.returnPhotos} onOpen={() => send({ type: 'open-press', path: TASK_ROUTES.returnsin })} /> : null}
      {frame.unsent ? <UnsentLines shown={frame.unsent} onOpen={(id) => send({ type: 'open-unsent', id })} /> : null}
    </>
  )
  const languages = frame.showLanguage ? (
    <LocalePicker
      label={t('frame.languageDialog.title')}
      hideLabel
      locale={locale}
      locales={locales}
      onPick={(next) => {
        if (pad) toTheTop()
        send({ type: 'locale', locale: next })
      }}
    />
  ) : null
  const crew = frame.crew ? <CrewStrip crew={frame.crew} signedIn={Boolean(frame.operator)} lead={Boolean(frame.crewLead)} onAdd={() => send({ type: 'crew-add' })} onChip={(workerId, name) => send({ type: 'crew-chip', workerId, name })} /> : null

  // owr-s5-25 step 7: the DS card only for refused actions (their one door, "Open queue") and the queue page's "Everything is recorded".
  const banner = frame.operator && topCardShows(frame) ? (
    <OfflineBanner
      online={frame.online}
      pending={frame.pending}
      refused={frame.refused ?? 0}
      offlineLabel={t('frame.offline')}
      sendingLabel={t('frame.sending')}
      pendingLabel={(count) => t('frame.pending', { count })}
      refusedLabel={(count) => t('frame.refused', { count })}
      syncedLabel={t('frame.synced')}
      showWhenSynced={frame.showSynced}
      lastSyncLabel={frame.lastSentAt ? t('frame.lastSent', { time: floorTime(frame.lastSentAt, { locale }) }) : undefined}
      onOpenQueue={frame.queueButton ? () => send({ type: 'queue' }) : undefined}
      queueLabel={t('frame.openQueue')}
    />
  ) : undefined

  return (
    <FloorDeviceContext.Provider value={frame.device ?? 'device'}>
    <FloorFrame
      label={title}
      muted={!device.sound}
      className={[device.large ? 'fw-floor-large' : '', frame.pad ? 'fw-floor-pad' : '', phone ? 'fw-floor-phone' : '', phone && warehouse ? departmentToneClass('slate') : phone && department ? departmentToneClass(department.tone) : ''].filter(Boolean).join(' ') || undefined}
      header={
        phone ? (
          <>
          {/* The page's name, for who listens: a phone's bar shows the way, not the name. Every page has this one main heading. */}
          <h1 className="sr-only">{title}</h1>
          <PhoneHead
            nav={phone.nav}
            department={department}
            all={all}
            warehouse={warehouse}
            person={frame.operator!.name}
            team={head.team}
            locale={locale}
            onBack={() => send({ type: 'back' })}
            onDepartment={() => phoneHead.openPick()}
            onHelp={() => send({ type: 'help', open: true })}
          />
          </>
        ) : (
          <FloorHeader
            start={start}
            title={
              <div className="fw-floor-title">
                <h1 className="fw-floor-title-main">{title}</h1>
                {where ? <span className="fw-floor-title-where">{where}</span> : null}
              </div>
            }
            end={end}
          />
        )
      }
      banner={
        phone ? (
          <>
            <PhoneTabs nav={phone.nav} warehouse={warehouse} problems={head.problems} calls={waiting} onPage={(to) => send({ type: 'nav', page: to })} />
            {banner}
          </>
        ) : (
          banner
        )
      }
      actions={foot}
      overlay={
        frame.idle ? (
          <IdleOverlay
            open={frame.idle.warning}
            secondsLeft={frame.idle.secondsLeft}
            title={t('frame.idle.title')}
            message={[t('frame.idle.message'), frame.idle.leaves ? t(`frame.idle.leaves.${frame.idle.leaves}`) : null].filter(Boolean).join(' ')}
            secondsLabel={(count) => t('frame.idle.seconds', { count })}
            stayLabel={t('frame.idle.stay')}
            onStay={() => send({ type: 'stay' })}
            signOutLabel={t('frame.idle.signOut')}
            onSignOut={() => send({ type: 'sign-out' })}
          />
        ) : undefined
      }
    >
      <div id="main-content" tabIndex={-1} className="fw-floor-job">
        {frame.numberFirst ? <NumberLine number={frame.numberFirst.number} /> : null}
        {frame.aloneNotice ? <AloneNoticeCard notice={frame.aloneNotice.notice} number={frame.aloneNotice.number} /> : null}
        {frame.pad ? null : hurtCard(frame.aloneNotice != null && isTheBigOne(frame.aloneNotice.notice.call))}
        {calls?.opened && calls.closeOpened ? <OpenedLine call={calls.opened} onClose={calls.closeOpened} /> : null}
        {frame.pad ? null : languages}
        <CallsHere strip={strip} notice={strip === null && frame.aloneNotice ? <AloneNoticeCard notice={frame.aloneNotice.notice} number={frame.aloneNotice.number} /> : null} covered={frame.idle?.warning ?? false} onStay={() => send({ type: 'stay' })} />
        {calls && !frame.pad ? <OwnHurtLines own={own} closed={ownClosed} number={calls.number} onOpen={(callId) => send({ type: 'call-own', callId })} onHelp={() => send({ type: 'help', open: true })} /> : null}
        {redFirst ? null : waits}
        {frame.usedInPage ? usedCard : null}
        {frame.leftHere ? (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CloudOff />
            </span>
            {t(frame.leftHere.own ? 'frame.leftHere.own' : 'frame.leftHere.shared', { count: frame.leftHere.count })}
            {frame.leftHere.opens ? ` ${t('frame.leftHere.opens')}` : null}
          </p>
        ) : null}
        {frame.pad ? null : crew}
        {frame.moveHeld ? (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CloudOff />
            </span>
            {t('frame.moveHeld')}
          </p>
        ) : null}
        {frame.asksAlarm ? <AskCard onAnswer={(yes) => send({ type: 'alarm-ask', yes })} /> : null}
        {frame.hurtHere ? <HurtHere model={frame.hurtHere} onPress={(another) => send({ type: 'hurt-here', another })} /> : null}
        {children}
        {redFirst ? waits : null}
        {frame.pad ? crew : null}
        {frame.pad ? languages : null}
      </div>
      <Modal
        open={Boolean(frame.menuOpen && frame.operator)}
        onClose={() => send({ type: 'menu', open: false })}
        title={frame.operator?.name ?? ''}
        size="sm"
        className="fw-floor-dialog"
      >
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <ScanLine />
            </span>
            {t('frame.menu.switch')}
          </p>
          <LocalePicker label={t('frame.menu.language')} locale={locale} locales={locales} onPick={(next) => send({ type: 'locale', locale: next })} />
          {frame.menu?.clock || frame.menu?.addPerson ? (
            <div className="fw-floor-row-actions">
              {frame.menu.clock ? (
                <FloorButton size="md" variant="secondary" icon={<Clock />} onClick={() => send({ type: 'clock' })}>
                  {t('tile.clock')}
                </FloorButton>
              ) : null}
              {frame.menu.myday ? (
                <FloorButton size="md" variant="secondary" icon={<UserRound />} onClick={() => send({ type: 'myday' })}>
                  {t('tile.myday')}
                </FloorButton>
              ) : null}
              {frame.menu.addPerson ? (
                <FloorButton size="md" variant="secondary" icon={<UserPlus />} heldReason={frame.menu.full ? t('crew.full', { max: frame.menu.full }) : undefined} onClick={() => send({ type: 'crew-add' })}>
                  {t('crew.add')}
                </FloorButton>
              ) : null}
              {frame.menu.crew ? (
                <FloorButton size="md" variant="secondary" icon={<Users />} onClick={() => send({ type: 'crew-end' })}>
                  {t('crew.end')}
                </FloorButton>
              ) : null}
            </div>
          ) : null}
          {frame.menu?.addPerson && frame.menu.full ? <p className="fw-floor-dialog-line fw-floor-muted">{t('crew.full', { max: frame.menu.full })}</p> : null}
          <div className="fw-floor-dialog-actions">
            <FloorButton size="lg" variant="secondary" icon={<X />} onClick={() => send({ type: 'menu', open: false })}>
              {t('frame.close')}
            </FloorButton>
            <FloorButton size="lg" variant="primary" icon={<LogOut />} onClick={() => send({ type: 'sign-out' })}>
              {t('frame.menu.signOut')}
            </FloorButton>
          </div>
        </div>
      </Modal>
      <Modal open={Boolean(frame.helpOpen)} onClose={() => send({ type: 'help', open: false })} title={t('frame.helpDialog.title')} size="sm" className="fw-floor-dialog" help={false}>
        <div className="fw-floor-dialog-body">
          {hurtCard(false)}
          <p className="fw-floor-dialog-line">{t('frame.helpDialog.body')}</p>
          {/* The card of a person hurt says the number itself. */}
          {frame.deviceHurt ? null : <EmergencyLine />}
          <p className="fw-floor-dialog-line fw-floor-muted">{t(frame.deviceHurt ? 'frame.helpDialog.else' : 'frame.helpDialog.later')}</p>
          <div className="fw-floor-dialog-actions">
            <FloorButton size="lg" variant="primary" icon={<X />} onClick={() => send({ type: 'help', open: false })}>
              {t('frame.close')}
            </FloorButton>
          </div>
        </div>
      </Modal>
      <Modal open={Boolean(frame.languageOpen)} onClose={() => send({ type: 'language', open: false })} title={t('frame.languageDialog.title')} size="sm" className="fw-floor-dialog">
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line fw-floor-muted">{t('frame.languageDialog.signedIn')}</p>
          <LocalePicker
            label={t('frame.languageDialog.title')}
            hideLabel
            locale={locale}
            locales={locales}
            onPick={(next) => {
              send({ type: 'locale', locale: next })
              send({ type: 'language', open: false })
            }}
          />
        </div>
      </Modal>
    </FloorFrame>
    </FloorDeviceContext.Provider>
  )
}

/** Each language named in its own words, never by a flag (A2 §3.1): big buttons, the current one pressed. owb-fl7: the floor's languages. */
function LocalePicker({ label, hideLabel, locale, locales, onPick }: { label: string; hideLabel?: boolean; locale: FloorLocale; locales: readonly FloorLocale[]; onPick: (locale: FloorLocale) => void }) {
  return (
    <div role="group" aria-label={label} className="fw-floor-locales">
      {hideLabel ? null : (
        <span className="fw-floor-locales-label" aria-hidden="true">
          {label}
        </span>
      )}
      <div className="fw-floor-locales-buttons">
        {locales.map((option) => (
          <FloorButton key={option} size="md" variant={option === locale ? 'primary' : 'secondary'} aria-pressed={option === locale} lang={option} dir={option === 'ur' ? 'rtl' : 'ltr'} onClick={() => onPick(option)}>
            {FLOOR_LOCALE_NAMES[option]}
          </FloorButton>
        ))}
      </div>
    </div>
  )
}
