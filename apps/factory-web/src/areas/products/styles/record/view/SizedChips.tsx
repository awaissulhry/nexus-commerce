'use client'

import { useState, type ReactNode } from 'react'
import { FilterChip } from '@nexus/ui/primitives'
import type { StyleView } from '../../api'
import { mayEditSizes, newestRevision, sizesFrozenFor } from '../../model'
import { ChangeAnywayWindow } from './ChangeAnywayWindow'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { useProductWords } from '../product-words'

/**
 * owb-pd-lm2 (look match A4 + A5, prototype prodBody / prodSizesTab "How it is sized"): two chips — Made to measure │ In sizes. They set
 * the product's made-to-measure flag (the facts' own save); held for a person who does not change the facts (the chips still say which).
 */
export function SizedChips({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  // owr-s4-f10 (W4): frozen once the newest revision is released; the person who keeps the facts changes it anyway, with a reason.
  const frozen = sizesFrozenFor(style, model.can)
  const may = (mayEditSizes(style, model.can) || frozen) && !model.busy
  const [asking, setAsking] = useState<boolean | null>(null)
  // a held chip says why (hover and the section's answer): busy, or the facts are not this person's to change
  const held = model.busy ? t('sizes.sized.busy') : t('sizes.readOnly')
  const set = (mtmAllowed: boolean) => {
    if (!may || mtmAllowed === style.mtmAllowed) return
    if (frozen) setAsking(mtmAllowed)
    else void actions?.onSaveIdentity?.({ mtmAllowed })
  }
  return (
    <div className="fw-pd-field">
      <span className="fw-pt-label" id="fw-pd-sized">
        {t('sizes.sized.label')}
      </span>
      {/* owr-s4-20c (look round 4 SP-3 a; design prod.js:76 `mfield` + v2.css:854 `.mfield .pchip{height:34px}`): 34 px chips (44 a phone) */}
      <span className="fw-pd-chips fw-pd-mchips" role="group" aria-labelledby="fw-pd-sized">
        <FilterChip pressed={style.mtmAllowed} disabled={!may} title={may ? undefined : held} onClick={() => set(true)}>
          {t('sizes.sized.mtm')}
        </FilterChip>
        <FilterChip pressed={!style.mtmAllowed} disabled={!may} title={may ? undefined : held} onClick={() => set(false)}>
          {t('sizes.sized.sizes')}
        </FilterChip>
      </span>
      {asking !== null && (
        <ChangeAnywayWindow
          revision={newestRevision(style.revisions)?.revision ?? null}
          busy={model.busy}
          onCancel={() => setAsking(null)}
          onConfirm={(overrideReason) => {
            const mtmAllowed = asking
            setAsking(null)
            void actions?.onSaveIdentity?.({ mtmAllowed, overrideReason })
          }}
        />
      )}
    </div>
  )
}

/** "Made to measure. Each piece is cut …" — the first sentence bold, as the prototype's answers. */
export function boldFirst(text: string): ReactNode {
  const at = text.indexOf('. ')
  return at < 0 ? <b>{text}</b> : (
    <>
      <b>{text.slice(0, at + 1)}</b> {text.slice(at + 2)}
    </>
  )
}
