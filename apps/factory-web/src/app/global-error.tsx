'use client'

import '@nexus/ui/styles/tokens.css'
import en from '../../messages/en/shell.json'
import it from '../../messages/it/shell.json'
import { FloorProblem } from '../floor/problem/FloorProblem'
import { codeMissing, isFloorPath, languageHere } from '../floor/problem/here'

/**
 * gh-b-8 (glitch hunt 12-07, BASE B9): the last page when even the root layout threw (it replaces the layout, so no words
 * provider and no styles of the app): the same shell words (`problem.*`), Italian or English by the browser's language,
 * Try again (Next's `reset`) and the start page. Before, Next's English-only built-in screen showed.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const italian = typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('it')
  const words = (italian ? it : en).problem
  // On a device of the floor: the red Help and the number to call, also now. The colours come with this page (tokens.css), the root brings none.
  if (typeof window !== 'undefined' && isFloorPath(window.location.pathname))
    return (
      <html lang={languageHere()}>
        <body style={{ margin: 0 }}>
          <FloorProblem kind={codeMissing(error) ? 'away' : 'broken'} onRetry={reset} />
        </body>
      </html>
    )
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
