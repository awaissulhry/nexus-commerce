'use client'

import { BellRing, MapPinCheck, Megaphone, ShieldAlert, Smartphone, Undo2, UserPlus } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { deptOf } from '../../basket/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { DeviceHurt } from '../use-device-hurt'
import { ClosedHurt } from './ClosedHurt'
import { NotSentYet } from './NotSentYet'
import { NumberLine } from './NumberLine'
import { WhereAreYou } from './WhereAreYou'
import '../calls.css'

/**
 * A person is hurt where nobody is signed in (the sign-in page, a tablet's clock): the red button and the number, and after the press how
 * each call stands: who comes (counted, never named), where they read that the person is (asked when nobody knows it), and "By mistake" in its
 * first minutes. Nobody knows who presses next, so an open call never hides the button for another person. `below`: the notice of somebody else's
 * call stands above it, whose "I am coming" is the one big button; this one is small, under a line of its own, so that no thumb takes it for it.
 */
export function DeviceHurtCard({ hurt, number, locale = 'en', online = true, below = false }: { readonly hurt: DeviceHurt; readonly number: string; readonly locale?: string; readonly online?: boolean; readonly below?: boolean }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const th = useT('floor-help')
  const calls = hurt.state?.calls ?? []
  const closed = hurt.state?.closed ?? null
  if (hurt.unsent !== null) return <NotSentYet number={number} ticks={hurt.unsent} />
  if (closed && calls.length === 0) return <ClosedHurt by={closed.by} label={th('hurt')} onPress={hurt.press} />
  const departments = (hurt.state?.departments ?? []).flatMap((look) => deptOf(look, locale) ?? [])
  // In the first minute a second tap is the same person's.
  const another = calls.some((call) => call.minutes > 0 || call.comers.length > 0)
  if (below && calls.length === 0 && !hurt.failed) {
    return (
      <section className="fw-calls fw-calls-below" aria-label={th('hurt')}>
        <FloorButton size="md" variant="secondary" icon={<ShieldAlert />} onClick={hurt.press}>
          {th('hurt')}
        </FloorButton>
      </section>
    )
  }
  return (
    <section className="fw-calls" aria-label={th('hurt')} aria-live="assertive">
      {hurt.failed ? <NotSentYet number={number} ticks="refused" /> : null}
      {calls.map((call) => (
        <article key={call.id} className="fw-call-alone">
          <p className="fw-call-who">
            {fw('alone.called')} {call.minutes > 0 ? t('since', { count: call.minutes }) : null}
          </p>
          {call.comers.length > 0 ? (
            call.comers.map((comer, index) => (
              <TaskLine key={index} tone={comer.here ? 'success' : 'info'} icon={<Smartphone />}>
                {t(comer.here ? 'comer.here' : 'comer.coming', { name: t('comer.somebody'), count: comer.minutes })}
              </TaskLine>
            ))
          ) : (
            <TaskLine tone={call.heard ? 'info' : 'danger'} icon={call.heard ? <Smartphone /> : <Megaphone />} alert={!call.heard}>
              {fw(call.heard ? 'heard.sentFloor' : 'heard.nobody')}
            </TaskLine>
          )}
          {call.place ? (
            <TaskLine tone="success" icon={<MapPinCheck />}>
              {t('alone.place', { name: call.place })}
            </TaskLine>
          ) : null}
          {call.asksPlace ? <WhereAreYou departments={departments} placing={hurt.telling} online={online} send={(action) => hurt.place(call.id, action.departmentId)} t={th} /> : null}
          {call.mistake ? (
            <FloorButton size="md" variant="secondary" block icon={<Undo2 />} onClick={() => hurt.mistake(call.id)}>
              {fw('alone.mistake')}
            </FloorButton>
          ) : null}
        </article>
      ))}
      <FloorButton size="lg" variant="danger" block icon={calls.length > 0 ? <BellRing /> : <ShieldAlert />} onClick={hurt.press}>
        {calls.length > 0 ? t('callAgain') : th('hurt')}
      </FloorButton>
      {another ? (
        <FloorButton size="lg" variant="danger" block icon={<UserPlus />} onClick={hurt.another}>
          {fw('alone.another')}
        </FloorButton>
      ) : null}
      <NumberLine number={number} />
    </section>
  )
}
