'use client'

import type { ReactElement } from 'react'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../record-panels/i18n'
import { Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { LINES_GRID_NS } from '../model'
import type { NotSavedAsk } from './use-settled-lines'

/**
 * "2 cells are not saved: line 3 Size · line 5 Pieces" — before the order is sent, confirmed, closed or left (`useSettledLines`): go on
 * without them, or go back to the first one. "Go back" has the keyboard: the ⌘ Enter that asked to send never answers it.
 */
export function NotSavedWindow({ ask }: { readonly ask: NotSavedAsk | null }): ReactElement | null {
  return ask ? (
    <WithMessages namespaces={[LINES_GRID_NS]}>
      <Question ask={ask} />
    </WithMessages>
  ) : null
}

function Question({ ask }: { readonly ask: NotSavedAsk }): ReactElement {
  const t = useT(LINES_GRID_NS)
  return (
    <Modal
      open
      onClose={() => ask.answer(false)}
      sheet
      size="sm"
      title={t('notSaved.head')}
      footer={
        <>
          <Button size="sm" onClick={() => ask.answer(true)}>
            {t(`notSaved.go.${ask.act}`)}
          </Button>
          <Button size="sm" variant="primary" onClick={() => ask.answer(false)} autoFocus>
            {t('notSaved.back')}
          </Button>
        </>
      }
    >
      <p role="alert">{ask.words}.</p>
      <p>{t('notSaved.why')}</p>
    </Modal>
  )
}
