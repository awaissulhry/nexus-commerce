import { Going } from '../going/Going'
import { createTranslator, messagesFor } from './messages'

/** Another page is on its way (lib/going). The words in both languages of the office and the portal (the page shows the one of `<html lang>`): without a network nothing can be fetched any more. */
export function GoingLine() {
  return (
    <Going>
      {(['en', 'it'] as const).map((language) => {
        const t = createTranslator(language, messagesFor(language, ['shell']).shell ?? {})
        return (
          <span key={language} lang={language} className="fw-going-in">
            <span data-for="opening">{t('going.opening')}</span>
            <span data-for="offline">{t('going.offline')}</span>
          </span>
        )
      })}
    </Going>
  )
}
