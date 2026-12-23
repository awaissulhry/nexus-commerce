'use client'

import { useState } from 'react'
import { Ambulance, BellOff, BellRing, Footprints, MapPin, MapPinCheck, Undo2, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { agoOf } from '../../calls/model'
import { NumberLine } from '../../calls/view/NumberLine'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { AloneNotice } from '../use-alone'
import { OpenedWords } from './OpenedLine'
import '../../calls/calls.css'

/**
 * A touched notice on a phone where nobody is signed in: what, where, and one button, before the PIN. "I am here" asks once, for after it everybody else is
 * quiet; "I cannot come" takes it back. Their shift is over: they may say that they are not in the factory, and this call rings no more here. It names nobody: whoever holds the phone may read it. A call that is about no person hurt says what and where; to answer it, its person signs in.
 */
export function AloneNoticeCard({ notice, number }: { readonly notice: AloneNotice; readonly number: string }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const { call, busy, failed, press } = notice
  const [arriving, setArriving] = useState(false)
  const open = call.status !== 'SOLVED' && call.status !== 'CANCELLED'
  if (!open || (!call.hurt && call.status === 'ON_THE_WAY')) {
    return (
      <TaskLine tone={open ? 'info' : 'success'} icon={<Footprints />}>
        <OpenedWords call={{ status: call.status, replaced: call.replaced, comes: null, place: call.place }} />
      </TaskLine>
    )
  }
  const Icon = call.hurt ? Ambulance : BellRing
  const ago = agoOf(call.minutes)
  return (
    <section className="fw-calls" aria-label={t('label')} aria-live="assertive">
      <article className="fw-call" data-tone={call.hurt ? 'danger' : 'warning'} data-hurt={call.hurt ? 'true' : undefined}>
        <Icon className="fw-call-icon" aria-hidden />
        <div className="fw-call-text">
          <h2 className="fw-call-who">{fw(call.hurt ? 'hurt' : 'somebody')}</h2>
          <p className="fw-call-what">
            <span className="fw-call-where">
              <MapPin aria-hidden />
              {call.place.name === null ? t('place.UNKNOWN') : t(`place.${call.place.told}`, { name: call.place.name })}
            </span>
            <span className="fw-call-since">{call.minutes === 0 ? fw('now') : t(ago.key, { count: ago.count })}</span>
          </p>
          {call.place.maybe ? <p className="fw-call-state">{call.place.maybe}</p> : null}
          {call.hurt ? <NumberLine number={number} /> : null}
          {call.away && !call.mine ? <p className="fw-call-state">{fw('youAway')}</p> : null}
          {call.mine ? <p className="fw-call-state">{fw(call.here ? 'youHere' : arriving ? 'askHere' : 'youCome')}</p> : null}
          {call.comers.map((comer, index) => (
            <p key={index} className="fw-call-state">
              {t(comer.here ? 'comer.here' : 'comer.coming', { name: t('comer.somebody'), count: comer.minutes })}
            </p>
          ))}
          {failed ? (
            <p className="fw-call-state" role="alert">
              {fw('failed')}
            </p>
          ) : null}
        </div>
        {call.hurt ? (
          <div className="fw-call-acts">
            {call.mine && !call.here && arriving ? (
              <>
                <FloorButton size="lg" variant="secondary" block icon={<X />} onClick={() => setArriving(false)}>
                  {fw('act.notYet')}
                </FloorButton>
                <FloorButton size="lg" variant="secondary" block icon={<MapPinCheck />} aria-busy={busy} onClick={() => press('HERE')}>
                  {fw('act.withThem')}
                </FloorButton>
              </>
            ) : call.here ? null : (
              <FloorButton size="lg" variant="danger" block icon={call.mine ? <MapPinCheck /> : <Footprints />} aria-busy={busy} onClick={() => (call.mine ? setArriving(true) : press('ON_THE_WAY'))}>
                {fw(call.mine ? 'act.here' : 'act.coming')}
              </FloorButton>
            )}
            {call.mine && (call.here || !arriving) ? (
              <FloorButton size="md" variant="secondary" block icon={<Undo2 />} aria-busy={busy} onClick={() => press('NOT_COMING')}>
                {fw('act.cannot')}
              </FloorButton>
            ) : null}
            {call.past && !call.away && !call.mine ? (
              <FloorButton size="md" variant="secondary" block icon={<BellOff />} aria-busy={busy} onClick={() => press('AWAY')}>
                {fw('act.away')}
              </FloorButton>
            ) : null}
          </div>
        ) : null}
      </article>
    </section>
  )
}
