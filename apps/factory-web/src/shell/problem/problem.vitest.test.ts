import { existsSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { PageProblem } from './PageProblem'
import { startOf } from './model'

/** gh-b-8 (glitch hunt 12-07, BASE B9): the app's own error and not-found pages instead of Next's English-only built-ins. */
const render = (locale: 'en' | 'it', kind: 'error' | 'notFound', onRetry?: () => void) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(PageProblem, { kind, startHref: '/', onRetry })))
const app = (file: string) => new URL(`../../app/${file}`, import.meta.url)

describe('our error and not-found pages', () => {
  it('lead back to the start of the part of the app the address belongs to', () => {
    expect([startOf('/floor/scan'), startOf('/p/SEED-C1/orders/1'), startOf('/p/signin/continue'), startOf('/w/XR/sales/xyz'), startOf('/nowhere'), startOf(null)]).toEqual([
      '/floor',
      '/p/SEED-C1',
      '/p/signin',
      '/',
      '/',
      '/',
    ])
  })

  it('say what happened in the person\'s language, with Try again for an error', () => {
    const error = render('en', 'error', () => undefined)
    expect(error).toContain('This page could not be shown')
    expect(error).toContain('Nothing you saved is lost')
    expect(error).toContain('Try again')
    expect(error).toContain('Go to the start')
    const missing = render('it', 'notFound')
    expect(missing).toContain('Questa pagina non esiste')
    expect(missing).toContain('Torna all&#x27;inizio')
    expect(missing).not.toContain('Riprova')
  })

  it('are the app\'s boundaries: app/error.tsx, app/not-found.tsx, app/global-error.tsx', () => {
    for (const file of ['error.tsx', 'not-found.tsx', 'global-error.tsx']) expect(existsSync(app(file)), file).toBe(true)
    expect(readFileSync(app('error.tsx'), 'utf8')).toContain('<PageProblem kind="error"')
    expect(readFileSync(app('not-found.tsx'), 'utf8')).toContain('<PageProblem kind="notFound"')
    expect(readFileSync(app('global-error.tsx'), 'utf8')).toContain('words.errorTitle')
  })
})
