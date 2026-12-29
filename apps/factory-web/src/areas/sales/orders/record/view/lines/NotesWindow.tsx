'use client'

import { useState, type ReactElement } from 'react'
import { Field } from '@nexus/ui/components'
import { Textarea } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import { LINES_GRID_NS } from '../../../../../../lib/lines-grid/model'
import { Frame } from '../Dialogs'

/** As long as the order keeps them (the API's own limits of a line's description and note). */
const MOST = { order: 1000, floor: 2000 } as const

/**
 * Session 2 PR 4 — the two texts of a line that have no column: the one on the order, which the customer sees, and the one for the floor.
 * They are typed like a cell: they wait with the other changes for "Review and save".
 */
export function NotesWindow({ title, order, floor, onUse, onClose }: { readonly title: string; readonly order: string; readonly floor: string; readonly onUse: (texts: { readonly order: string; readonly floor: string }) => void; readonly onClose: () => void }): ReactElement {
  const t = useT('orders')
  const g = useT(LINES_GRID_NS)
  const [texts, setTexts] = useState({ order, floor })
  return (
    <Frame title={title} held={null} go={() => onUse(texts)} goLabel={g('notes.use')} onClose={onClose} problem={null}>
      <Field label={t('lines.notes.customer')}>
        <Textarea rows={3} maxLength={MOST.order} value={texts.order} data-autofocus onChange={(event) => setTexts((now) => ({ ...now, order: event.target.value }))} />
      </Field>
      <Field label={t('lines.notes.floor')}>
        <Textarea rows={3} maxLength={MOST.floor} value={texts.floor} onChange={(event) => setTexts((now) => ({ ...now, floor: event.target.value }))} />
      </Field>
      <p className="fw-so-hint">{g('notes.how')}</p>
    </Frame>
  )
}
