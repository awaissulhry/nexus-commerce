import { useT } from '../../../../../lib/i18n/provider'

/** "Badly hurt? Call 112 first.": at the desk words, on a phone one tap calls (hurt-screen.css shows one of the two). */
export function EmergencyLine({ number }: { number: string }) {
  const t = useT('office-hurt-alarm')
  return (
    <p className="fw-hurt-line">
      <span className="fw-hurt-desk-only">{t('call', { number })}</span>
      <a className="fw-hurt-touch-only" href={`tel:${number.replace(/[^\d+]/g, '')}`}>
        {t('call', { number })}
      </a>
    </p>
  )
}
