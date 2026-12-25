import { useLocale } from '../../../../../lib/i18n/provider'
import type { ReturnLine, Rma } from '../../api'
import { useWords } from '../../view/parts'

/** The customer's note, and what they would like: small lines under the reason. */
export function NoteAndWish({ line }: { line: Pick<ReturnLine, 'reasonNote' | 'wanted'> }) {
  const t = useWords()
  return (
    <>
      {line.reasonNote ? (
        <span className="fw-q-hint fw-rr-ellipsis" title={line.reasonNote}>
          {line.reasonNote}
        </span>
      ) : null}
      {line.wanted ? <span className="fw-q-hint fw-rr-ellipsis" title={t('said.wants', { wish: t(`said.wish.${line.wanted}`) })}>{t('said.wants', { wish: t(`said.wish.${line.wanted}`) })}</span> : null}
    </>
  )
}

/** The customer asked for it themselves: then no wish means "you decide". Typed in the office, nobody asked them. */
export const askedByCustomer = (rma: Pick<Rma, 'channel'>): boolean => rma.channel === 'PORTAL' || rma.channel === 'LINK'

/** What the customer says of a garment, where somebody looks at it and decides: the reason, their own words, and what they would like. */
export function CustomerSaid({ line, asked }: { line: Pick<ReturnLine, 'reason' | 'reasonCode' | 'reasonNote' | 'wanted'>; asked: boolean }) {
  const t = useWords()
  const locale = useLocale()
  const reason = line.reason ? (locale === 'it' ? line.reason.labelIt : line.reason.labelEn) : line.reasonCode
  return (
    <p className="fw-rr-said">
      <span className="fw-q-hint">{t('said.customer')}</span> <strong>{reason}</strong>
      {line.reasonNote ? ` · “${line.reasonNote}”` : ''}
      {line.wanted || asked ? ` · ${t('said.wants', { wish: t(`said.wish.${line.wanted ?? 'none'}`) })}` : ''}
    </p>
  )
}
