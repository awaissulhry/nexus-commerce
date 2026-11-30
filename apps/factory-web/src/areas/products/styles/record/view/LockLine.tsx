'use client'

import { Lock } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { StyleView } from '../../api'
import { draftOf, revisionInView, startRevisionHeld } from '../../model'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { useProductWords } from '../product-words'

/**
 * owb-pd-lm3/lm7 (look match A5 + A6, prototype lockLine): a released revision in view is frozen — ONE quiet line in the tab's own words
 * (a key of products-overview), and the way on to an open draft. owr-s4-11 (look SP-20; prototype prod.js:74 lockLine): no button in
 * the line — for who may start one it says "Start the next revision to change it." (the band's "Start revision n" starts it, one path).
 * owr-s4-14b (look SP-8; prototype prod.js:73 matLock): `start={false}` — the owner's Materials line ends "A cost can change at any time."
 * (its own words), never "Start the next revision to change it."; the way to an open draft stays.
 */
export function LockLine({ style, model, actions, words, start = true }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; words: string; start?: boolean }) {
  const { t } = useProductWords()
  const tp = useT('products')
  const revision = revisionInView(style.revisions, model.revisionId)
  if (!revision || revision.status === 'DRAFT') return null
  const draft = draftOf(style.revisions)
  const startHeld = startRevisionHeld(style, model.can)
  return (
    <p className="fw-pd-lock">
      <Lock size={14} aria-hidden /> {t(words, { revision: revision.revision })}
      {draft && draft.id !== revision.id ? (
        <Button size="sm" variant="quiet" onClick={() => actions?.onRevision?.(draft.id)}>
          {tp('record.goToDraft', { revision: draft.revision })}
        </Button>
      ) : start && !startHeld ? (
        <> {tp('record.lockStart')}</>
      ) : null}
    </p>
  )
}
