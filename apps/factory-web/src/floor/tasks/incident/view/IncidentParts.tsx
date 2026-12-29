'use client'

import { useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Ambulance, BellRing, CircleAlert, Footprints, HeartPulse, PhoneCall, Trash2, UserRound, UserRoundPlus, UsersRound } from 'lucide-react'
import type { CallCloser } from '@nexus/factory-domain/production/calls/closed'
import { nobodyComes } from '@nexus/factory-domain/production/calls/rules'
import { emergencyLink } from '@nexus/factory-domain/safety/incidents/emergency'
import { FloorButton } from '@nexus/ui/floor'
import { ReasonGrid, type ReasonTile } from '@nexus/ui/floor/ReasonGrid/index'
import { useReasonWords } from '../../../../lib/ds-words/reason-grid'
import { formatTime } from '../../../../lib/i18n/format'
import { INTL_LOCALE, type Locale } from '../../../../lib/i18n/locales'
import type { Translate } from '../../../../lib/i18n/messages'
import { useT } from '../../../../lib/i18n/provider'
import type { Department } from '../../../../lib/department/model'
import { heardLineOf, type HeardCallLine, type HeardWords } from '../../../calls/heard'
import { AnotherPerson } from '../../../calls/view/AnotherPerson'
import { AskMistake } from '../../../calls/view/AskMistake'
import { ComingLines, type ComerLine } from '../../../calls/view/ComingLines'
import { SamePerson } from '../../../calls/view/SamePerson'
import type { SamePersonModel } from '../../../calls/same'
import { ClosedHurt } from '../../../calls/view/ClosedHurt'
import { HeardLine } from '../../../calls/view/HeardLine'
import { NotSentYet } from '../../../calls/view/NotSentYet'
import { useWhatNow, WhatNowLine } from '../../../calls/view/WhatNowLine'
import { WhereAreYou } from '../../../calls/view/WhereAreYou'
import { TaskLine, Ticks, type TickState } from '../../shared/view/TaskParts'
import type { PersonDraft } from '../model'
import '../../../frame/view/emergency-line.css'

/**
 * The parts of SCR-230 (B-W2b-137): the emergency first (design floor.incident sec:emergency "Banner (floor size)": the DS
 * Banner is console sized, so the floor's own notice card carries it, named in the notes), the short emergency line every
 * later step keeps (design "Emergency number always shown"), the one-tap pick grid (DS ReasonGrid: a tap or Enter moves on,
 * arrows only move the pick, so the keyboard never jumps a step), and the people of an incident.
 */

export interface FirstAider {
  readonly name: string
  readonly shift: string | null
}

/**
 * The red button: one tap sends the call for a person hurt, from every device. `failed`: this device could neither send nor keep it (call out
 * loud, call the number). Once the office has it, `place`: where they are is asked (null: it is known), never before.
 */
export type HelpButton =
  | { readonly kind: 'send'; readonly label: string; readonly busy?: boolean; readonly failed?: boolean }
  /** Somebody else closed it: who, as a role. */
  | { readonly kind: 'closed'; readonly label: string; readonly by: CallCloser }
  /** `pressedAt`: when the last one was pressed on this device; `count`: how many wait, one for each person hurt. */
  | { readonly kind: 'queued'; readonly label: string; readonly ticks: TickState; readonly refusal: string | null; readonly pressedAt?: string | null; readonly count?: number }
  | { readonly kind: 'open'; readonly label: string; readonly status: 'SENT' | 'SEEN' | 'ON_THE_WAY'; readonly place?: 'ask' | 'busy' | 'failed' | null; readonly comers?: readonly ComerLine[]; readonly heard?: HeardWords | null; readonly sentAt?: string; /** Their "By mistake" was refused: the call was pressed again since. */ readonly notOver?: boolean }

/** Where the page says what became of the red button. */
export const HURT_STATE_ID = 'fw-in-hurt-state'

export interface EmergencyModel {
  /** 112: factory-domain's, so it shows before any read and with no network. */
  readonly number: string | null
  /** This device can call it: a phone. A tablet shows the number only. */
  readonly dials?: boolean
  /** The site's first aiders in force; null: never read on this tablet (offline since it started). */
  readonly firstAiders: readonly FirstAider[] | null
  /** Read earlier, shown from this tablet's memory. */
  readonly asOf?: string | null
  readonly help: HelpButton
  /** Their two open calls: is it one person? */
  readonly same?: SamePersonModel | null
  /** The places to tap once the call is out. */
  readonly departments?: readonly Department[]
  /** Where they stood last and have not said today. */
  readonly stoodAt?: string | null
  readonly online?: boolean
}

export type EmergencyAction = { readonly type: 'callHelp' } | { readonly type: 'callAnother' } | { readonly type: 'openHelp' } | { readonly type: 'hurtPlace'; readonly departmentId: string } | { readonly type: 'hurtMistake' }

/** "Someone badly hurt?": 112 first, the first aiders by name, and the call for help. Before any form. */
export function EmergencyBanner({ model, t, locale, onAction, headingId }: { model: EmergencyModel; t: Translate; locale: Locale; onAction: (action: EmergencyAction) => void; headingId: string }) {
  const aiders = model.firstAiders
  // The call is out: the question and the number take one line, so that how the call stands and "Where is the hurt person?" are in sight with their keys.
  const short = model.help.kind !== 'send' && model.dials === true && model.number !== null
  return (
    <section id={HURT_STATE_ID} className="fw-floor-notice fw-floor-notice-card fw-in-emergency" data-tone="danger" data-short={short || undefined} aria-labelledby={headingId}>
      <span className="fw-floor-inline-icon fw-in-emergency-icon" aria-hidden="true">
        <Ambulance />
      </span>
      <div className="fw-floor-notice-card-text">
        <h2 id={headingId} className="fw-in-emergency-title">
          {t('emergency.title')}
        </h2>
        <div className="fw-in-emergency-first">
          <p className="fw-in-emergency-call">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <PhoneCall />
            </span>
            <span className="fw-in-emergency-words">{t('emergency.callFirst')}</span>
            {model.number === null ? (
              <strong>{t('emergency.ambulance')}</strong>
            ) : (
              <strong className="fw-in-emergency-number" aria-label={t('emergency.numberLabel', { number: model.number })}>
                {model.number}
              </strong>
            )}
          </p>
          {model.dials && model.number !== null ? (
            <FloorButton size="lg" variant="secondary" block icon={<PhoneCall />} href={emergencyLink(model.number)}>
              {t('emergency.callNow')}
            </FloorButton>
          ) : null}
        </div>
        {/* The red button, and what became of it, before the names: on a small phone it must be in sight at once. */}
        <HelpCall model={model} t={t} onAction={onAction} />
        {aiders === null ? (
          <p className="fw-in-emergency-line">{t('emergency.aidersUnknown')}</p>
        ) : aiders.length === 0 ? (
          <p className="fw-in-emergency-line">{t('emergency.aidersNone')}</p>
        ) : (
          <div className="fw-in-emergency-aiders">
            <h3 className="fw-in-emergency-line">{t('emergency.aiders', { count: aiders.length })}</h3>
            <ul className="fw-in-aiders">
              {aiders.map((aider, index) => (
                <li key={`${aider.name}-${index}`}>
                  <span className="fw-floor-inline-icon" aria-hidden="true">
                    <HeartPulse />
                  </span>
                  <span>{aider.shift ? t('emergency.aiderShift', { name: aider.name, shift: aider.shift }) : aider.name}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {model.asOf ? <p className="fw-floor-muted">{t('emergency.asOf', { time: formatTime(model.asOf, { locale }) })}</p> : null}
      </div>
    </section>
  )
}

/** "It did not go. Call 1122, and call out loud."; a device that knows no number says the ambulance. */
const failedWords = (t: Translate, number: string | null): string => (number === null ? t('emergency.helpFailedAmbulance') : t('emergency.helpFailed', { number }))

function HelpCall({ model, t, onAction }: { model: EmergencyModel; t: Translate; onAction: (action: EmergencyAction) => void }) {
  const th = useT('floor-help')
  const tb = useT('floor-help2')
  const tc = useT('floor-calls')
  const { help } = model
  const sendButton = (label: string, busy = false) => (
    <FloorButton size="lg" variant="danger" data-hurt-button="true" icon={<BellRing />} heldReason={busy ? t('held.busy') : null} onClick={() => onAction({ type: 'callHelp' })}>
      {t('emergency.helpCall', { call: label })}
    </FloorButton>
  )
  switch (help.kind) {
    case 'send':
      return (
        <div className="fw-in-help">
          {help.failed ? (
            <p className="fw-in-emergency-line" role="alert">
              <strong>{failedWords(t, model.number)}</strong>
            </p>
          ) : null}
          {sendButton(help.label, help.busy)}
          <p className="fw-floor-muted">{t('emergency.helpOneTap')}</p>
        </div>
      )
    case 'queued':
      return (
        <div className="fw-in-help" role="status">
          {help.ticks === 'refused' ? (
            <>
              <p className="fw-in-emergency-line">
                <strong>{t('emergency.helpRefused', { call: help.label })}</strong> <Ticks state={help.ticks} />
              </p>
              <p className="fw-in-emergency-line">{help.refusal ?? failedWords(t, model.number)}</p>
              {sendButton(help.label)}
            </>
          ) : help.ticks === 'recorded' ? (
            <p className="fw-in-emergency-line">
              <strong>{t('emergency.helpOpen.SENT', { call: help.label })}</strong> <Ticks state={help.ticks} />
            </p>
          ) : (
            <>
              <NotSentYet number={model.number} ticks={help.ticks} count={help.count ?? 1} />
              {/* No network: a second person hurt is kept too. While it is on its way the card of the call brings this button. */}
              {help.ticks === 'saved' && help.pressedAt ? <AnotherPerson waits sentAt={help.pressedAt} onPress={() => onAction({ type: 'callAnother' })} /> : null}
            </>
          )}
        </div>
      )
    case 'closed':
      return (
        <div className="fw-in-help">
          <ClosedHurt by={help.by} label={t('emergency.helpCall', { call: help.label })} onPress={() => onAction({ type: 'callHelp' })} />
        </div>
      )
    case 'open': {
      // What to do now stands first, above the question and its keys, which fill the screen of a phone. Then where the hurt person is, before who has the call.
      const call = { status: help.status, heard: help.heard ?? null, hurt: true, comers: help.comers ?? [] }
      const ask = help.place ? <WhereAreYou hurt departments={model.departments ?? []} last={model.stoodAt ?? null} placing={help.place === 'ask' ? null : help.place} online={model.online ?? true} send={({ departmentId }) => onAction({ type: 'hurtPlace', departmentId })} t={th} /> : null
      const nobody = ask !== null && heardLineOf(call)?.tone === 'danger'
      return (
        <div className="fw-in-help" role="status">
          <HelpOpen call={call} status={help.status} since={help.sentAt ?? null} label={help.label} t={t} />
          {help.notOver ? <p className="fw-in-emergency-line" role="alert">{tc('calledAgain')}</p> : null}
          <WhatNowLine call={call} since={help.sentAt ?? null} number={model.number} otherwise={nobody ? <p className="fw-in-emergency-line"><strong>{model.number === null ? tc('notSent.doAmbulance') : tc('notSent.do', { number: model.number })}</strong></p> : null} />
          {ask}
          {/* An open call of before: first a window over everything, "is it the same person?", or the helpers run past whoever is hurt here. */}
          {model.same ? <SamePerson model={model.same} online={model.online ?? true} number={model.number} /> : null}
          <ComingLines comers={help.comers ?? []} />
          {/* Until somebody says that they come: who only marked it seen in the office helps nobody. The first line above says that it was seen. */}
          {nobodyComes(help) ? <HeardLine call={call} hurtSince={help.sentAt ?? null} emergency={model.number} seenSaid nowSaid /> : null}
          <FloorButton size="lg" variant="danger" data-hurt-button="true" icon={<BellRing />} onClick={() => onAction({ type: 'callHelp' })}>
            {tc('callAgain')}
          </FloorButton>
          {help.sentAt ? <AnotherPerson sentAt={help.sentAt} onPress={() => onAction({ type: 'callAnother' })} /> : null}
          <FloorButton size="md" variant="secondary" icon={<Footprints />} onClick={() => onAction({ type: 'openHelp' })}>
            {t('emergency.helpFollow')}
          </FloorButton>
          {help.status === 'ON_THE_WAY' ? null : (
            <AskMistake label={tb('card.mistake')} onYes={() => onAction({ type: 'hurtMistake' })} />
          )}
        </div>
      )
    }
  }
}

/** The call is out, and whether somebody comes. Two minutes later nobody is there: then only that it is out, for "somebody is coming" is a comfort that is not true. */
function HelpOpen({ call, status, since, label, t }: { readonly call: HeardCallLine; readonly status: 'SENT' | 'SEEN' | 'ON_THE_WAY'; readonly since: string | null; readonly label: string; readonly t: Translate }) {
  const now = useWhatNow(call, since)
  return (
    <p className="fw-in-emergency-line">
      <strong>{t(`emergency.helpOpen.${now === 'nobodyCame' ? 'SENT' : status}`, { call: label })}</strong>
    </p>
  )
}

/** The line every later step keeps: 112, and the first aiders' count (design "Emergency number always shown"). One press rings the number. */
export function EmergencyLine({ model, t, injury }: { model: EmergencyModel; t: Translate; injury: boolean }) {
  const count = model.firstAiders?.length ?? null
  const aiders = count !== null && count > 0 ? ` ${t('emergency.lineAiders', { count })}` : ''
  if (model.number === null)
    return (
      <TaskLine tone="danger" icon={<PhoneCall />}>
        {t(injury ? 'emergency.lineInjuryAmbulance' : 'emergency.lineAmbulance')}
        {aiders}
      </TaskLine>
    )
  return (
    <a className="fw-emergency-line" href={emergencyLink(model.number)}>
      <PhoneCall aria-hidden />
      <span className="fw-emergency-words">
        {t(injury ? 'emergency.lineInjury' : 'emergency.line', { number: model.number })}
        {aiders}
      </span>
    </a>
  )
}

// ---- the pick grid ---------------------------------------------------------------------------------------------------------

const ARROWS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'])

/**
 * The DS ReasonGrid as a one-tap step (its question is the step's heading, so the grid keeps it for screen readers only): a tap (or Enter / Space) on a tile picks it and moves on; arrows only move the pick
 * (the grid is a radio group: an arrow picks), so the keyboard never jumps a step by itself; a tap or Enter on the tile already
 * picked moves on too.
 */
export function PickStep({ label, tiles, value, onPick, locale }: { label: string; tiles: readonly ReasonTile[]; value: string | null; onPick: (id: string, advance: boolean) => void; locale: Locale }) {
  const words = useReasonWords()
  const last = useRef<'pointer' | 'arrow' | 'key'>('pointer')
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (ARROWS.has(event.key)) {
      last.current = 'arrow'
      return
    }
    last.current = 'key'
    if (event.key !== 'Enter' && event.key !== ' ') return
    const id = (event.target as HTMLElement).closest('[data-reason-id]')?.getAttribute('data-reason-id')
    // Enter on the tile already picked: the grid does nothing (no change), so the step moves on here.
    if (id && id === value) {
      event.preventDefault()
      onPick(id, true)
    }
  }
  // A tap on the tile already picked (one passed on by another screen): the grid sees no change, so the step moves on here.
  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (last.current !== 'pointer') return
    const id = (event.target as HTMLElement).closest('[data-reason-id]')?.getAttribute('data-reason-id')
    if (id && id === value) onPick(id, true)
  }
  return (
    <div className="fw-in-pick" onKeyDownCapture={onKeyDownCapture} onPointerDownCapture={() => (last.current = 'pointer')} onClickCapture={onClickCapture}>
      <ReasonGrid label={label} hideLabel reasons={tiles} value={value} onChange={(id) => onPick(id, last.current !== 'arrow')} words={words} locale={INTL_LOCALE[locale]} />
    </div>
  )
}

// ---- the people of an incident ------------------------------------------------------------------------------------------------

export type PeopleAction =
  | { readonly type: 'addMe' }
  | { readonly type: 'addWorker' }
  | { readonly type: 'addColleague' }
  | { readonly type: 'addOutside' }
  | { readonly type: 'involvement'; readonly id: string; readonly involvement: 'INJURED' | 'INVOLVED' }
  | { readonly type: 'removePerson'; readonly id: string }

const whoIcon = (who: PersonDraft['who']): ReactNode => (who === 'ME' ? <UserRound /> : who === 'WORKER' || who === 'COLLEAGUE' ? <UsersRound /> : <UserRoundPlus />)

/** The person as this one report shows them. */
const nameOf = (person: PersonDraft, t: Translate): string =>
  person.who === 'ME' ? t('people.me', { name: person.name }) : person.who === 'OUTSIDE' ? t('people.outsideName', { name: person.name }) : person.who === 'COLLEAGUE' && person.name === '' ? t('people.colleague') : person.name

/**
 * Who was hurt or there (an incident only): each row hurt or only there, removable; the injury itself is the office's. `named`: this device
 * knows the people of the site by name; else a colleague is written by hand, or not named yet.
 */
export function PeopleSection({ people, held, named, t, onAction }: { people: readonly PersonDraft[]; named: boolean; held: { me: string | null; worker: string | null; outside: string | null }; t: Translate; onAction: (action: PeopleAction) => void }) {
  return (
    <section className="fw-floor-section" aria-labelledby="fw-in-people">
      <h3 id="fw-in-people" className="fw-floor-subtitle">
        {t('people.title')}
      </h3>
      <p className="fw-floor-muted">{t('people.hint')}</p>
      {people.length > 0 ? (
        <ul className="fw-in-people" aria-label={t('people.list', { count: people.length })}>
          {people.map((person) => (
            <li key={person.id} className="fw-in-person">
              <span className="fw-floor-inline-icon" aria-hidden="true">
                {whoIcon(person.who)}
              </span>
              <span className="fw-in-person-name">{nameOf(person, t)}</span>
              <span className="fw-in-person-how" role="group" aria-label={t('people.how', { name: nameOf(person, t) })}>
                {(['INJURED', 'INVOLVED'] as const).map((involvement) => (
                  <FloorButton
                    key={involvement}
                    size="md"
                    variant={person.involvement === involvement ? (involvement === 'INJURED' ? 'danger' : 'primary') : 'secondary'}
                    aria-pressed={person.involvement === involvement}
                    onClick={() => onAction({ type: 'involvement', id: person.id, involvement })}
                  >
                    {t(`people.${involvement}`)}
                  </FloorButton>
                ))}
              </span>
              <FloorButton size="md" variant="quiet" icon={<Trash2 />} aria-label={t('people.remove', { name: nameOf(person, t) })} onClick={() => onAction({ type: 'removePerson', id: person.id })} />
            </li>
          ))}
        </ul>
      ) : null}
      <div className="fw-in-add">
        <FloorButton size="lg" variant="secondary" icon={<UserRound />} heldReason={held.me ? t(held.me) : null} onClick={() => onAction({ type: 'addMe' })}>
          {t('people.addMe')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" icon={<UsersRound />} heldReason={held.worker ? t(held.worker) : null} onClick={() => onAction({ type: named ? 'addWorker' : 'addColleague' })}>
          {t(named ? 'people.addWorker' : 'people.colleague')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" icon={<UserRoundPlus />} heldReason={held.outside ? t(held.outside) : null} onClick={() => onAction({ type: 'addOutside' })}>
          {t('people.addOutside')}
        </FloorButton>
      </div>
    </section>
  )
}

/** A refusal in this screen's words, or the API's. */
export function RefusalLine({ text }: { text: string }) {
  return (
    <TaskLine tone="danger" icon={<CircleAlert />} alert>
      {text}
    </TaskLine>
  )
}
