import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * One word for one thing, in all that a customer reads: the paper, its mail, the page behind its link and the portal say "offerta", never
 * "preventivo". The office's own pages are not looked at here (its half of a shared file neither), nor the estimate of a repair, which is
 * another thing.
 */
const MESSAGES = join(import.meta.dirname, '../../messages/it')
const CUSTOMER_FILES = readdirSync(MESSAGES).filter((name) => /^(portal.*|link-.*|.*-link)\.json$/.test(name))

const textsOf = (value: unknown, path: string): string[] =>
  typeof value === 'string' ? [`${path}: ${value}`] : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => textsOf(item, `${path}.${key}`)) : []
const read = (name: string): Record<string, unknown> => JSON.parse(readFileSync(join(MESSAGES, name), 'utf8')) as Record<string, unknown>

describe('the customer reads one word for an offer', () => {
  it('no page of the portal and no page behind a link says "preventivo"', () => {
    expect(CUSTOMER_FILES).toEqual(expect.arrayContaining(['portal.json', 'portal-documents.json', 'link-pay.json', 'quote-link.json']))
    const texts = [...CUSTOMER_FILES.flatMap((name) => textsOf(read(name), name)), ...textsOf(read('quote-proofs.json').link, 'quote-proofs.json.link')]
    expect(texts.length).toBeGreaterThan(1000)
    expect(texts.filter((text) => /preventiv/i.test(text))).toEqual([])
  })
})
