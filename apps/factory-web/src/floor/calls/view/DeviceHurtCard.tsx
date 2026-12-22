'use client'

import { BellRing, ShieldAlert, Smartphone, Megaphone } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { DeviceHurt } from '../use-device-hurt'
import { ClosedHurt } from './ClosedHurt'
import { NotSentYet } from './NotSentYet'
import { NumberLine } from './NumberLine'
import '../calls.css'

/**
 * A person is hurt where nobody is signed in (the sign-in page, a tablet's clock): the red button and the number, and after the press how
 * the call stands. It names nobody: neither who called nor who comes.
 */
export function DeviceHurtCard({ hurt, number }: { readonly hurt: DeviceHurt; readonly number: string | null }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const th = useT('floor-help')
  const call = hurt.state?.call ?? null
  const closed = hurt.state?.closed ?? null
  if (hurt.unsent !== null) return <NotSentYet number={number} ticks={hurt.unsent} />
  if (closed && !call) return <ClosedHurt by={closed.by} label={th('hurt')} onPress={hurt.press} />
  return (
    <section className="fw-calls" aria-label={th('hurt')} aria-live="assertive">
      {hurt.failed ? <NotSentYet number={number} ticks="refused" /> : null}
      {call ? (
        <>
          <p className="fw-call-who">{fw('alone.called')}</p>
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
        </>
      ) : null}
      <FloorButton size="lg" variant="danger" block icon={call ? <BellRing /> : <ShieldAlert />} onClick={hurt.press}>
        {call ? t('callAgain') : th('hurt')}
      </FloorButton>
      <NumberLine number={number} />
    </section>
  )
}
