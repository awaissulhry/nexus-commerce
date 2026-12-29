'use client'

import { ShieldAlert } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useT } from '../../../lib/i18n/provider'
import { EmergencyLine } from '../../frame/view/EmergencyLine'
import type { TickState } from '../../tasks/shared/view/TaskParts'
import { AnotherPerson } from './AnotherPerson'
import { NotSentYet } from './NotSentYet'

/** The calls for a person hurt that wait on this device: where they stand, how many (one for each person), and when the last one was pressed. */
export interface HurtWaits {
  readonly ticks: TickState
  readonly count: number
  readonly pressedAt: string
}

export interface HurtHereModel {
  readonly number: string | null
  readonly waits: HurtWaits | null
  /** The device could neither keep nor send the press. */
  readonly failed: boolean
}

/**
 * The page of Help is not on this device and there is no network. A person hurt never waits for a page: the number and the red button stand right
 * here, on the page the person is on, and the press is kept as on the page itself.
 */
export function HurtHere({ model, onPress }: { readonly model: HurtHereModel; readonly onPress: (another: boolean) => void }) {
  const th = useT('floor-help')
  const { number, waits, failed } = model
  return (
    <section className="fw-calls" aria-label={th('hurt')}>
      {waits ? <NotSentYet number={number} ticks={waits.ticks} count={waits.count} /> : failed ? <NotSentYet number={number} ticks="refused" /> : <EmergencyLine number={number} />}
      {waits ? (
        waits.ticks === 'saved' ? <AnotherPerson waits sentAt={waits.pressedAt} onPress={() => onPress(true)} /> : null
      ) : (
        <FloorButton size="lg" variant="danger" block data-hurt-button="true" icon={<ShieldAlert />} onClick={() => onPress(false)}>
          {th('hurt')}
        </FloorButton>
      )}
    </section>
  )
}
