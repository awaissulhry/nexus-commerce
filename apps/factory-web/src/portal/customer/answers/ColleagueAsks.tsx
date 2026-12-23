'use client'

import { useState } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { askColleague } from './api'
import type { ColleagueAsk } from './model'
import { useAnswerWords } from './words'
import './answers.css'

/**
 * What only a colleague who sees prices can answer: said in one line, with one press that tells them ("Ask Bianca"). The reader never sees the
 * amount, nor here. Draws nothing when there is none.
 */
export function ColleagueAsks({ asks, api, held = null }: { readonly asks: readonly ColleagueAsk[]; readonly api: ApiClient | null; readonly held?: string | null }) {
  const { t, aboutWords } = useAnswerWords()
  const { toast } = useToast()
  const [asked, setAsked] = useState<Readonly<Record<string, 'sending' | 'done'>>>({})
  if (asks.length === 0) return null
  const press = async (ask: ColleagueAsk) => {
    if (!api || asked[ask.id]) return
    setAsked((now) => ({ ...now, [ask.id]: 'sending' }))
    try {
      const { names, again } = await askColleague(api, ask.id)
      setAsked((now) => ({ ...now, [ask.id]: 'done' }))
      toast(t(again ? 'colleague.already' : 'colleague.told', { names: names.join(', ') }), 'success')
    } catch (error) {
      setAsked(({ [ask.id]: _gone, ...rest }) => rest)
      toast(isApiError(error) && error.kind === 'conflict' && error.message ? error.message : t('colleague.failed'), 'danger')
    }
  }
  return (
    <ul className="fw-pans-colleagues">
      {asks.map((ask) => (
        <li key={ask.id}>
          <span>
            <strong>
              {t(`kind.${ask.kind}`)} · {aboutWords(ask.about)}
            </strong>
            <small>{ask.colleagues.length > 0 ? t('colleague.why', { names: ask.colleagues.join(', ') }) : t('colleague.nobody')}</small>
          </span>
          {ask.colleagues.length > 0 ? (
            <Button size="sm" heldReason={held ?? (asked[ask.id] === 'sending' ? t('window.sending') : asked[ask.id] === 'done' ? t('colleague.done') : null)} onClick={() => void press(ask)}>
              <MessageCircleQuestion size={14} aria-hidden />
              {ask.colleagues.length === 1 ? t('colleague.ask', { name: ask.colleagues[0]! }) : t('colleague.askThem')}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
