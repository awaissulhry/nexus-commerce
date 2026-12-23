'use client'

import type { ChangedAsk } from './model'
import { useAnswerWords } from './words'
import './answers.css'

/** A design that was changed after it was asked about: no button, one line that says what comes. Draws nothing when there is none. */
export function ChangedAsks({ asks }: { readonly asks: readonly ChangedAsk[] }) {
  const { t, aboutWords } = useAnswerWords()
  if (asks.length === 0) return null
  return (
    <ul className="fw-pans-colleagues">
      {asks.map((ask) => (
        <li key={ask.id}>
          <span>
            <strong>
              {t(`kind.${ask.kind}`)} · {aboutWords(ask.about)}
            </strong>
            <small>{t('changed.why')}</small>
          </span>
        </li>
      ))}
    </ul>
  )
}
