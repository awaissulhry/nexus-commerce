'use client'

import { useT } from '../../../../lib/i18n/provider'
import { FloatLine, useFloatShown } from '../../../frame/view/FloatLine'

/**
 * owr-s5-19 step 11 (look rows W-19 (2), W-21 (2); P/app.js:220 fask: the window closes and the toast says "Asked. You see here when it is
 * done.") — after an ask went (from the Ask window, or the locked basket's one-tap "Ask the team leader"), the floor's ONE short floating
 * line (frame/view/FloatLine, owr-s5-17) says it for its 2.6 s. `at`: when the ask went (ms); null: nothing to say.
 */
export function AskedLine({ at }: { readonly at: number | null }) {
  const t = useT('floor-help2')
  return useFloatShown(at) ? <FloatLine words={t('ask.asked')} /> : null
}
