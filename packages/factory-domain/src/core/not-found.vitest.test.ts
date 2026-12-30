import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DomainError, inWords, issuesInBoth, NotFoundError, said, wordsOfRefusal } from './errors'
import { NOT_THERE, notFoundInItalian } from './not-found'
import * as browser from './not-found.browser'

const words = (error: DomainError) => wordsOfRefusal(error.message, error.words, error.issues)

/** Another customer's record and one that does not exist: the answer may not tell them apart, in no language. */
describe('what is hidden answers as what is not there', () => {
  const list = { en: 'Order not found.', it: notFoundInItalian('Order not found.')! }

  it('has one Italian, whatever the place that refused gives', () => {
    const what = 'Order'
    const answers = [
      new NotFoundError('Order not found.'),
      new NotFoundError(`${what} not found.`),
      new NotFoundError('Order not found.', 'Quest’ordine è di un altro cliente.'),
      new DomainError('not_found', 'Order not found.', [], { en: 'Order not found.', it: 'Altro.' }),
      new DomainError('not_found', 'Order not found.', [{ path: 'orderId', ...inWords('Order not found.', 'Altro.') }]),
    ]
    for (const answer of answers) expect(words(answer)).toEqual(list)
  })

  it('also after somebody said it in other words, and in an issue', () => {
    said('Order not found.', 'Altro.')
    expect(words(new NotFoundError('Order not found.'))).toEqual(list)
    const issues = [{ path: 'orderId', message: 'Order not found.' }, { path: 'orderId', ...inWords('Order not found.', 'Altro.') }]
    expect(issuesInBoth(issues)).toEqual([0, 1].map(() => ({ path: 'orderId', message: 'Order not found.', words: list })))
  })

  it('"Not found." alone never has words of its own', () => {
    expect(words(new NotFoundError())).toBeUndefined()
    expect(words(new NotFoundError('Not found.', 'La foto non si trova.'))).toBeUndefined()
    expect(issuesInBoth([{ path: 'a', ...inWords('Not found.', 'La foto non si trova.') }])).toEqual([{ path: 'a', message: 'Not found.' }])
  })

  it('what a customer, or whoever reads a label, does not find', () => {
    expect(words(new NotFoundError('File ask not found.'))?.it).toBe('La richiesta di file non si trova.')
    expect(words(new NotFoundError('We could not find this code. Check it on the label.'))?.it).toBe('Non troviamo questo codice. Controllatelo sull’etichetta.')
  })

  it('leaves every other sentence as it is', () => {
    const other = new NotFoundError('No made-up thing carries this label.', 'Niente di inventato ha questa etichetta.')
    expect(words(other)).toEqual({ en: 'No made-up thing carries this label.', it: 'Niente di inventato ha questa etichetta.' })
    expect(notFoundInItalian('constructor')).toBeUndefined()
  })
})

/** The list is for every server, always; only a browser goes without (package.json `exports`). */
describe('the list and its two readers', () => {
  const src = join(import.meta.dirname, '..')
  it('a server that names nothing gets the full list; a browser an empty one with the same names', () => {
    const { exports: doors } = JSON.parse(readFileSync(join(src, '../package.json'), 'utf8')) as { exports: Record<string, unknown> }
    expect(doors['./core/not-found']).toEqual({ browser: './src/core/not-found.browser.ts', default: './src/core/not-found.ts' })
    expect(Object.keys(NOT_THERE).length).toBeGreaterThan(500)
    expect(Object.keys(browser)).toEqual(['NOT_THERE', 'notFoundInItalian'])
    expect([browser.NOT_THERE, browser.notFoundInItalian('Order not found.')]).toEqual([{}, undefined])
  })
  it('nobody takes it past that door', () => {
    const past = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.ts') && !/not-found\.(?:browser|vitest\.test)\.ts$/.test(path) && /from '\.[^']*\/not-found(?:\.browser)?'/.test(readFileSync(join(src, path), 'utf8')))
    expect(past).toEqual([])
  })
})
