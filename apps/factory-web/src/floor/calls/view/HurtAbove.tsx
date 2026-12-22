'use client'

import { useEffect, useMemo, useState } from 'react'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useWindowOpen } from '../../../lib/window-shell/window-help'
import { hurtAbove, nextUp } from '../model'
import { CallsStrip, type CallsStripProps } from './CallsStrip'

/**
 * A person hurt calls while a window covers the page (counts, a PIN, a list): the call comes up above it, with the same card and the same
 * buttons. It stays when the person says "I am coming", for it says where to go; it leaves when the call is over, or when they put it away: the
 * card still stands on the page under the windows.
 */
export function HurtAbove(props: Omit<CallsStripProps, 'unsent'>) {
  const t = useT('floor-calls')
  const covered = useWindowOpen()
  const [away, setAway] = useState<ReadonlySet<string>>(() => new Set())
  const [up, setUp] = useState(false)
  const above = useMemo(() => hurtAbove(props.calls, props.sent, props.cards, away), [props.calls, props.sent, props.cards, away])
  useEffect(() => setUp((now) => nextUp(now, covered, above)), [covered, above])
  if (!up || above.list.length === 0) return null
  return (
    <Modal open onClose={() => setAway(new Set([...away, ...above.list.map((call) => call.id)]))} title={t('hurt')} size="md" className="fw-floor-dialog" help={false} counts={false}>
      <CallsStrip {...props} calls={above.list} />
    </Modal>
  )
}
