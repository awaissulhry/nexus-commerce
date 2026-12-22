'use client'

import Link from 'next/link'
import { Undo2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import type { Act } from '../api'
import { actSaid, backButton, noBackWord } from '../model'
import type { Say } from '../say'

/** The button of an act's way back: at once, after a question, or on the delivery it came with; where there is none, a word why. */
export function ActBackButton({ act, prefix, say, undoing, onUndo, onTakeBack }: { readonly act: Act; readonly prefix: string; readonly say: Say; readonly undoing: string | null; readonly onUndo: (act: Act) => void; readonly onTakeBack: (act: Act) => void }) {
  const { t } = say
  const button = backButton(act, say.today, say.dayOf)
  const what = actSaid(act)
  const name = t(what.key, what.params)
  if (button === 'UNDO')
    return (
      <Button size="sm" aria-label={t('undo.undoOf', { what: name })} disabled={undoing === act.id} onClick={() => onUndo(act)}>
        <Undo2 size={14} aria-hidden /> {t('undo.undo')}
      </Button>
    )
  if (button === 'ASK')
    return (
      <Button size="sm" aria-label={t('undo.takeBackOf', { what: name })} onClick={() => onTakeBack(act)}>
        {t('undo.takeBack')}
      </Button>
    )
  if (button === 'DELIVERY' && act.receipt)
    return (
      <Button size="sm" variant="quiet" asChild>
        <Link href={`${prefix}/warehouse/receipts/${act.receipt.id}`}>{t('undo.delivery')}</Link>
      </Button>
    )
  const word = act.back.way === 'NONE' ? noBackWord(act.back.why) : null
  return word ? <span className="fw-bn-hint">{t(word)}</span> : null
}

/** When it was, and who did it (a worker only where the plant shows its workers' names). */
export const actUnder = (act: Act, say: Say): string => [act.isBack ? say.t('undo.isBack') : null, say.when(act.at), act.by].filter(Boolean).join(' · ')
