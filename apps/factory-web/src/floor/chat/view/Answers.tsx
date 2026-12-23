'use client'

import { Check, Clock, TriangleAlert } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { Translate } from '../../../lib/i18n/messages'
import type { ComposerAction } from './Composer'

/**
 * Somebody else spoke last: three big answers, one tap each. "OK" (I read it, I do it) and "Later" mark that message for everybody in the chat; "Problem"
 * opens the floor's help window, it is not only a word in a chat. A chat that calls nobody has the first two.
 */
export function Answers({ messageId, problem, busy, t, onAction }: { messageId: string; problem: boolean; busy: boolean; t: Translate; onAction: (action: ComposerAction) => void }) {
  const say = (word: 'OK' | 'LATER') => () => (busy ? undefined : onAction({ type: 'ok', id: messageId, word }))
  return (
    <div className="fw-fchat-answers" role="group" aria-label={t('answer.label')}>
      <FloorButton variant="secondary" className="fw-fchat-answer is-ok" icon={<Check />} onClick={say('OK')}>
        {t('answer.ok')}
      </FloorButton>
      <FloorButton variant="secondary" className="fw-fchat-answer is-later" icon={<Clock />} onClick={say('LATER')}>
        {t('answer.later')}
      </FloorButton>
      {problem ? (
        <FloorButton variant="secondary" className="fw-fchat-answer is-problem" icon={<TriangleAlert />} aria-haspopup="dialog" onClick={() => onAction({ type: 'help', kind: 'PROBLEM' })}>
          {t('answer.problem')}
        </FloorButton>
      ) : null}
    </div>
  )
}
