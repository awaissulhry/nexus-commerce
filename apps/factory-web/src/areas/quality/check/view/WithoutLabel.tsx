'use client'

import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { LABEL_REASONS } from '@nexus/factory-domain/quality/release/basket'
import { Field } from '@nexus/ui/components'
import { FilterChip, Input } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { CHECK_NS } from '../model'

/**
 * No garment label can be printed for the pieces chosen: why they go without one, on the page itself (one press on a reason, or one's own
 * words). It goes with the press, and the record keeps it (the fixed reasons in English). View only.
 */
export function WithoutLabel({ reason, busy, onReason }: { readonly reason: string; readonly busy: boolean; readonly onReason: (reason: string) => void }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const fixed = LABEL_REASONS.find(({ words }) => words.en === reason)
  return (
    <div className="fw-qc-without" role="group" aria-label={t('without.title')}>
      <b>{t('without.title')}</b>
      <span className="fw-q-actions">
        {LABEL_REASONS.map(({ code, words }) => (
          <FilterChip key={code} pressed={fixed?.code === code} onClick={() => (busy ? undefined : onReason(fixed?.code === code ? '' : words.en))}>
            {words[locale === 'it' ? 'it' : 'en']}
          </FilterChip>
        ))}
      </span>
      <Field label={t('without.own')}>
        <Input value={fixed ? '' : reason} maxLength={OVERRIDE_REASON.max} disabled={busy} onChange={(event) => onReason(event.target.value)} />
      </Field>
    </div>
  )
}
