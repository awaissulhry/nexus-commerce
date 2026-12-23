import { Button } from '@nexus/ui/primitives'
import { createTranslator, messagesFor } from './messages'
import { FLOOR_LOCALES } from './locales'

/**
 * One line that says what is wrong with the words of a page: a part waits for words that do not come, or they came from another version of the app
 * (`<html data-words>`, word-lists.browser.ts). It stands in every page the server sends, out of sight, in each language of the app (base.css shows the
 * one `<html lang>` says), because it must speak when nothing can be fetched and before the page's programs run. So it has no program of its own either:
 * "Try again" is heard by word-lists.browser.ts, and the other act is a link to this same address.
 */
export function WordsLine() {
  return (
    <div className="fw-words-line" role="alert">
      {FLOOR_LOCALES.map((language) => {
        const t = createTranslator(language === 'ur' ? 'en' : language, messagesFor(language, ['floor']).floor ?? {})
        return (
          <div key={language} lang={language} dir={language === 'ur' ? 'rtl' : undefined} className="fw-words-line-in">
            <span data-for="late">
              {t('wordsLine.late')}
              <Button size="sm" data-words-again="">
                {t('wordsLine.again')}
              </Button>
            </span>
            <span data-for="other">
              {t('wordsLine.other')}
              <a href="">{t('wordsLine.load')}</a>
            </span>
          </div>
        )
      })}
    </div>
  )
}
