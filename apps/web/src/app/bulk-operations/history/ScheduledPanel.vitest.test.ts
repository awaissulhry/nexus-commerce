/**
 * History › Scheduled › Delete asks the DS confirm a question it can answer. The confirm refuses an impact with a
 * destructive reach and no reversal ("typed reach has no reversal") and keeps its Delete button held, so on main the
 * schedules could not be deleted at all (found in the AUTO-1 browser check).
 */
import { describe, expect, it } from 'vitest'
import { canConfirmAction } from '@/design-system/components'
import { validateImpact } from '@/design-system/grid'
import { scheduleDeleteImpact } from './ScheduledPanel'
import type { ScheduleRow } from './historyModel'

const row = (id: string, name: string) => ({ id, name } as unknown as ScheduleRow)

describe('History › Scheduled › Delete', () => {
  it('🔴 the confirm accepts the question, and its Delete button arms once the person ticks', () => {
    for (const rows of [[row('a', 'Nightly prices')], [row('a', 'A'), row('b', 'B')]]) {
      const impact = scheduleDeleteImpact(rows)
      expect(validateImpact(impact)).toEqual([])
      expect(canConfirmAction(impact, '', true)).toBe(true)
    }
  })
})
