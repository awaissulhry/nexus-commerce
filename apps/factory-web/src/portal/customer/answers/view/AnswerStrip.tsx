'use client'

import { useEffect } from 'react'
import { FileText, ImageIcon } from 'lucide-react'
import { Skeleton } from '@nexus/ui/primitives'
import { faceOf, type Ask } from '../model'
import type { AskFiles } from '../use-files'
import { useAnswerWords } from '../words'
import '../answers.css'

/** The things that need a yes, small and side by side; a press opens the window on that one. */
export function AnswerStrip({ asks, files, onOpen }: { readonly asks: readonly Ask[]; readonly files: AskFiles; readonly onOpen: (id: string) => void }) {
  const words = useAnswerWords()
  const { want } = files
  useEffect(() => {
    for (const ask of asks) {
      const face = faceOf(ask)
      if (face) want(face)
    }
  }, [asks, want])
  return (
    <ul className="fw-pans-strip">
      {asks.map((ask) => {
        const face = faceOf(ask)
        const state = face ? files.of(face) : null
        return (
          <li key={ask.id}>
            <button type="button" aria-haspopup="dialog" aria-label={words.t('strip.open', { name: words.cardOf(ask), about: words.aboutOf(ask) })} onClick={() => onOpen(ask.id)}>
              <span className="fw-pans-face">{state?.state === 'picture' ? <img src={state.url} alt="" /> : state?.state === 'loading' ? <Skeleton height={44} /> : state?.state === 'pdf' ? <FileText size={22} aria-hidden /> : <ImageIcon size={22} aria-hidden />}</span>
              <span className="fw-pans-words">
                <span className="fw-pans-name">{words.cardOf(ask)}</span>
                <span className="fw-pans-about">{words.aboutOf(ask)}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
