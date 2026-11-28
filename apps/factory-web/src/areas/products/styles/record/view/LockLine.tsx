'use client'

import { Lock } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { StyleView } from '../../api'
import { draftOf, nextRevisionNumber, revisionInView, startRevisionHeld } from '../../model'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { useProductWords } from '../product-words'

/**
 * owb-pd-lm3/lm7 (look match A5 + A6, prototype lockLine): a released revision in view is frozen — ONE quiet line in the tab's own words
 * (a key of products-overview), and the way on: to the open draft, or Start revision n (for who may).
 */
export function LockLine({ style, model, actions, words }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; words: string }) {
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
      ) : !startHeld ? (
        <Button size="sm" variant="quiet" onClick={() => actions?.onDialog?.({ kind: 'startRevision' })}>
          {tp('action.startRevision', { revision: nextRevisionNumber(style.revisions) })}
        </Button>
      ) : null}
    </p>
  )
}
