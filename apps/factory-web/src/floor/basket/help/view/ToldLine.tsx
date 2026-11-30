'use client'

import { useT } from '../../../../lib/i18n/provider'
import { FloatLine, useFloatShown } from '../../../frame/view/FloatLine'

/**
 * owr-s5-20 step 5 (look rows W-83 (3), S5-15 (4); P/app.js:196 problem: the window closes and the toast says "The team leader and the
 * office are told."; P/fplus.js:252 a team leader who tells a problem reads "The office is told." (W1-19)) — after a problem was told,
 * the floor's ONE short floating line (frame/view/FloatLine, as AskedLine says an ask) says who knows now, for its 2.6 s. `at`: when the
 * problem went (ms); null: nothing to say. `leader`: the person telling it leads the team (floor.lead).
 */
export function ToldLine({ at, leader }: { readonly at: number | null; readonly leader: boolean }) {
  const t = useT('floor-help2')
  return useFloatShown(at) ? <FloatLine words={t(leader ? 'problem.toldOffice' : 'problem.told')} /> : null
}
