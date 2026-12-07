import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { abilitiesOf } from '../model'

// gh-s1-quotes-held (glitch hunt 12-07, BASE sweep P3; the shape of owr-a-gh10): /sales/quotes for a role without quotes.view (the
// Planner) says "You don't have access to quotes" at once and sends no read (before: GET /sales/quotes ×5 and GET /parties, each 403).
const here = dirname(fileURLToPath(import.meta.url))
const read = (path: string) => readFileSync(join(here, path), 'utf8')

describe('gh-s1-quotes-held: the Quotes page of a role that may not see quotes', () => {
  it('quotes.view decides it (the Planner has none)', () => {
    expect(abilitiesOf(['planning.view', 'planning.promise.view']).view).toBe(false)
    expect(abilitiesOf(['quotes.view']).view).toBe(true)
  })

  it('without it the page draws the step and mounts no reader: the list hook lives only in the reader', () => {
    const page = read('./QuotesPage.tsx')
    expect(page).toContain("  const may = abilitiesOf(useOfficeSession().permissions).view\n  return <WithMessages namespaces={['sales']}>{may ? <QuotesContainer /> : <QuotesNoAccess />}</WithMessages>")
    expect(read('./view/QuotesNoAccess.tsx')).toContain("<EmptyState title={t('list.noAccess')} description={t('record.state.forbidden.body')} />")
    expect(page.match(/useQuotesList\(/g)?.length).toBe(1)
    expect(page.slice(page.indexOf('function QuotesContainer()'))).toContain('useQuotesList({ basePath: QUOTES_PATH })')
  })

  it('its words, en and it', () => {
    expect(read('../../../../../messages/en/sales.json')).toContain('"noAccess": "You don\'t have access to quotes",')
    expect(read('../../../../../messages/it/sales.json')).toContain('"noAccess": "Non hai accesso ai preventivi",')
  })
})
