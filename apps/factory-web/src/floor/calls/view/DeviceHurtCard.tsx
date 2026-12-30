'use client'

import { useEffect, useRef, useState } from 'react'
import { BellRing, CircleAlert, MapPin, MapPinCheck, Megaphone, PhoneCall, ShieldAlert, Smartphone, Undo2, UserPlus, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { placeFor, readerLocaleOf } from '@nexus/factory-domain/production/calls/place'
import { nobodyCameFrom } from '@nexus/factory-domain/production/calls/ring'
import { deptOf } from '../../basket/model'
import { windowToTop } from '../../frame/into-view'
import { restInside } from '../../frame/window-ground'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { agoOf, comerSaid } from '../model'
import type { DeviceHurt, DeviceHurtState } from '../use-device-hurt'
import { whatNowWords } from '../what-now'
import { ClosedHurt } from './ClosedHurt'
import { NotSentYet } from './NotSentYet'
import { NumberLine } from './NumberLine'
import { WhereAreYou } from './WhereAreYou'
import '../calls.css'

type Comers = DeviceHurtState['calls'][number]['comers']
/** Somebody said that they come, and two minutes later nobody is there. Here only the whole minutes are known. */
export const nobodyCame = (comers: Comers): boolean => (nobodyCameFrom(comers.map((comer) => ({ at: -comer.minutes * 60_000, here: comer.here }))) ?? 1) <= 0

/** What the calls say to who waits, without the minutes: one that is new, who comes or is there or did not come, whether anybody has it, its place. */
export const saysOf = (calls: readonly Pick<DeviceHurtState['calls'][number], 'id' | 'heard' | 'place' | 'comers'>[]): string =>
  JSON.stringify(calls.map((call) => [call.id, call.heard, call.place, call.comers.map((comer) => comer.here), nobodyCame(call.comers)]))

/**
 * A person is hurt where nobody is signed in (the sign-in page, a tablet's clock): the red button and the number, and after the press how
 * each call stands: who comes (counted, never named), where they read that the person is (asked when nobody knows it, and put right with one tap),
 * and "By mistake" in its first minutes, asked once because it ends a call that somebody may be coming to. Nobody knows who presses next, so
 * an open call never hides the button for another person. `below`: the notice of somebody else's call stands above it, whose
 * "I am coming" is the one big button; this one is small, under a line of its own, so that no thumb takes it for it.
 */
export function DeviceHurtCard({ hurt, number, locale = 'en', online = true, below = false }: { readonly hurt: DeviceHurt; readonly number: string | null; readonly locale?: string; readonly online?: boolean; readonly below?: boolean }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const th = useT('floor-help')
  /** What a card of a call asks now: where they are instead, or whether it was a mistake. */
  const [asks, setAsks] = useState<{ readonly callId: string; readonly what: 'place' | 'mistake' } | null>(null)
  const asked = (callId: string, what: 'place' | 'mistake') => asks?.callId === callId && asks.what === what
  const calls = hurt.state?.calls ?? []
  const closed = hurt.state?.closed ?? null
  // Whoever waits for help reads who comes first: a new state begins at the top of the window, also after the place was tapped further down.
  const card = useRef<HTMLElement>(null)
  const says = saysOf(calls)
  const said = useRef(says)
  useEffect(() => {
    if (said.current === says) return
    said.current = says
    if (windowToTop(card.current)) restInside()
  }, [says])
  if (hurt.unsent !== null) {
    return (
      <>
        <NotSentYet number={number} ticks={hurt.unsent} count={hurt.unsentCount ?? 1} />
        {/* No network: a second person hurt is kept too. */}
        {hurt.unsent === 'saved' ? (
          <FloorButton size="lg" variant="danger" block data-hurt-button="true" icon={<UserPlus />} heldReason={hurt.rests ? t('notSent.rests') : null} onClick={hurt.another}>
            {fw('alone.another')}
          </FloorButton>
        ) : null}
      </>
    )
  }
  // After "Yes, it was a mistake" the red button comes back under the finger: the second tap of the same hand calls nobody again (../../frame/red-button.ts).
  if (closed && calls.length === 0)
    return (
      <section ref={card} className="fw-calls" aria-label={th('hurt')}>
        {hurt.failed ? <NotSentYet number={number} ticks="refused" /> : null}
        {/* The person may still be hurt: the number stands here as in every other state. */}
        <NumberLine number={number} />
        <ClosedHurt by={closed.by} label={th('hurt')} onPress={hurt.press} />
      </section>
    )
  const departments = (hurt.state?.departments ?? []).flatMap((look) => deptOf(look, locale) ?? [])
  const named = (hurt.state?.departments ?? []).map((look) => ({ name: look.name, shortName: look.shortName ?? look.name, nameI18n: look.nameI18n ?? null }))
  // "Call again" rings the open ones, so the way to call for somebody else stands beside it from the first moment (it rests for the second tap).
  const another = calls.length > 0
  if (below && calls.length === 0 && !hurt.failed) {
    return (
      <section className="fw-calls fw-calls-below" aria-label={th('hurt')}>
        <FloorButton size="md" variant="secondary" data-hurt-button="true" icon={<ShieldAlert />} onClick={hurt.press}>
          {th('hurt')}
        </FloorButton>
      </section>
    )
  }
  return (
    <section ref={card} className="fw-calls" aria-label={th('hurt')} aria-live="assertive">
      {hurt.failed ? <NotSentYet number={number} ticks="refused" /> : null}
      {/* First, whatever stands under it. */}
      <NumberLine number={number} />
      {calls.map((call) => (
        <article key={call.id} className="fw-call-alone">
          <p className="fw-call-who">
            {fw('alone.called')} {call.minutes > 0 ? t(agoOf(call.minutes).key, { count: agoOf(call.minutes).count }) : null}
          </p>
          {call.comers.length > 0 ? (
            <>
              {nobodyCame(call.comers) ? (
                <TaskLine tone="danger" icon={<PhoneCall />} alert>
                  <strong>{whatNowWords(t, 'nobodyCame', number)}</strong>
                </TaskLine>
              ) : null}
              {call.comers.map((comer, index) => (
                <TaskLine key={index} tone={comer.here ? 'success' : 'info'} icon={<Smartphone />}>
                  {comerSaid(t, t('comer.somebody'), comer)}
                </TaskLine>
              ))}
              {nobodyCame(call.comers) ? <p className="fw-call-state">{fw('comer.press')}</p> : null}
            </>
          ) : (
            <>
              {/* Here only the whole minutes are known: from the first one on, as on every page of who is signed in (../what-now.ts). */}
              {call.minutes >= 1 ? (
                <TaskLine tone="danger" icon={<PhoneCall />} alert>
                  <strong>{whatNowWords(t, 'unanswered', number)}</strong>
                </TaskLine>
              ) : null}
              <TaskLine tone={call.heard ? 'info' : 'danger'} icon={call.heard ? <Smartphone /> : <Megaphone />} alert={!call.heard}>
                {fw(call.heard ? 'heard.sentFloor' : 'heard.nobody')}
              </TaskLine>
            </>
          )}
          {call.place ? (
            <TaskLine tone="success" icon={<MapPinCheck />}>
              {/* Kept in the company's language: here in the one this page speaks. */}
              {t('alone.place', { name: placeFor(call.place, named, readerLocaleOf(locale, 'it')) })}
            </TaskLine>
          ) : null}
          {call.place && call.changesPlace && !asked(call.id, 'place') ? (
            <FloorButton size="md" variant="secondary" block icon={<MapPin />} onClick={() => setAsks({ callId: call.id, what: 'place' })}>
              {fw('alone.change')}
            </FloorButton>
          ) : null}
          {call.asksPlace || (call.changesPlace && asked(call.id, 'place')) ? (
            <WhereAreYou
              hurt
              departments={departments}
              placing={hurt.telling?.callId === call.id ? hurt.telling.state : null}
              online={online}
              // The question stays until the place went: a wrong one is never left there without a word.
              send={(action) => void hurt.place(call.id, action.departmentId).then((went) => (went ? setAsks(null) : undefined))}
              t={th}
            />
          ) : null}
          {call.mistake && asked(call.id, 'mistake') ? (
            <>
              <p className="fw-call-state" role="alert">
                {fw('alone.askMistake')}
              </p>
              {hurt.telling?.callId === call.id && hurt.telling.state === 'failed' ? (
                <TaskLine tone="danger" icon={<CircleAlert />} alert>
                  {fw('failed')}
                </TaskLine>
              ) : null}
              <FloorButton size="lg" variant="primary" block icon={<X />} onClick={() => setAsks(null)}>
                {fw('alone.noMistake')}
              </FloorButton>
              <FloorButton
                size="lg"
                variant="secondary"
                block
                icon={<Undo2 />}
                onClick={() => {
                  void hurt.mistake(call.id).then((went) => (went ? setAsks(null) : undefined))
                }}
              >
                {fw('alone.yesMistake')}
              </FloorButton>
            </>
          ) : call.mistake ? (
            <FloorButton size="md" variant="secondary" block icon={<Undo2 />} onClick={() => setAsks({ callId: call.id, what: 'mistake' })}>
              {fw('alone.mistake')}
            </FloorButton>
          ) : null}
        </article>
      ))}
      <FloorButton size="lg" variant="danger" block data-hurt-button="true" icon={calls.length > 0 ? <BellRing /> : <ShieldAlert />} onClick={hurt.press}>
        {calls.length > 0 ? t('callAgain') : th('hurt')}
      </FloorButton>
      {another ? (
        <FloorButton size="lg" variant="danger" block data-hurt-button="true" icon={<UserPlus />} heldReason={hurt.rests ? t('alone.rests') : null} onClick={hurt.another}>
          {fw('alone.another')}
        </FloorButton>
      ) : null}
      {another && hurt.rests ? <p className="fw-call-state">{fw('alone.rests')}</p> : null}
    </section>
  )
}
