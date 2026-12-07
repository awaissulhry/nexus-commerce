'use client'

import en from '../../messages/en/shell.json'
import it from '../../messages/it/shell.json'

/**
 * gh-b-8 (glitch hunt 12-07, BASE B9): the last page when even the root layout threw (it replaces the layout, so no words
 * provider and no styles of the app): the same shell words (`problem.*`), Italian or English by the browser's language,
 * Try again (Next's `reset`) and the start page. Before, Next's English-only built-in screen showed.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const italian = typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('it')
  const words = (italian ? it : en).problem
  return (
    <html lang={italian ? 'it' : 'en'}>
      <body>
        <main id="main-content">
          <h1>{words.errorTitle}</h1>
          <p>{words.errorBody}</p>
          <p>
            <button type="button" onClick={reset}>
              {words.retry}
            </button>{' '}
            <a href="/">{words.start}</a>
          </p>
        </main>
      </body>
    </html>
  )
}
