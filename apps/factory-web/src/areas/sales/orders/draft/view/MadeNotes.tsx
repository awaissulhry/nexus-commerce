'use client'

import { Banner } from '@nexus/ui/components'
import { useLocale } from '../../../../../lib/i18n/provider'
import { useFlowWords } from '../../record/flow-words'
import type { ConfirmAnswer } from '../api'
import { madeNotesOf } from '../confirm-model'

/** Session 2 PR 4: what the order made says beside it ("54 long" is made as 54), one line each, in the reader's language; nothing to say: nothing. */
export function MadeNotes({ made }: { made: ConfirmAnswer['made'] }) {
  const locale = useLocale()
  const f = useFlowWords()
  const notes = madeNotesOf(made, locale, f)
  if (notes.length === 0) return null
  return (
    <Banner tone="warning" title={f('cf.madeNotes')}>
      <ul className="fw-od-notes">
        {notes.map((words) => (
          <li key={words}>{words}</li>
        ))}
      </ul>
    </Banner>
  )
}
