import { describe, expect, it } from 'vitest'
import { ALL_PARTS, copiedWords, copyContext, copyText, timeWords, type CopyInput } from './copy-for-ai.js'
import { namesOf } from './message-privacy.js'

const now = new Date('2027-01-07T08:12:00Z')
const cell = (size: string, here: number) => ({ size, productId: size, sku: size, here, amazon: null, coming: 0, ordered: size === 'M', wanted: false })
const input: CopyInput = {
  channel: 'AMAZON', place: 'Italy', route: 'AMAZON_MAIL', language: 'it', timeZone: 'Europe/Rome', now,
  person: { names: namesOf('Marco Provini'), address: ['Via Inventata 12', 'Testopoli', '36199'] },
  messages: [
    { id: 'b', from: 'BUYER', at: new Date('2027-01-07T08:05:00Z'), text: 'Sono Marco Provini, Via Inventata 12. Meglio la L grazie. 333 123 4567, marco@example.test' },
    { id: 'a', from: 'US', at: new Date('2027-01-07T07:56:00Z'), text: 'Buongiorno Marco, la taglia M è giusta?' },
  ],
  order: { number: '405-7718203-5519942', ships: 'US', shipBy: new Date('2027-01-08T11:00:00Z'), state: 'to ship', lines: [{ name: 'Storm Touring Jacket', colour: 'black', size: 'M', quantity: 1 }] },
  sizes: { productId: 'p', name: 'Storm Touring Jacket', colour: 'black', cells: [cell('S', 4), cell('M', 0), cell('L', 11)], kept: null, measures: [{ key: 'chest', label: 'Chest cm', values: [[92, 96], [97, 102], null] }], measuresFrom: 'OWN' },
}

describe('copyContext and copyText', () => {
  it('the whole text: rule, chat in order, order, sizes, stock — and nothing of the person', () => {
    const text = copyText(copyContext(input))
    expect(text).toBe([
      'You help a shop answer a buyer. Write the answer in Italian: polite and short, no links, no phone, no e-mail, under 2,000 signs. The size in an Amazon order cannot be changed: the buyer must cancel it and order again. Promise nothing that is not written here.',
      'CHAT\nShop, 08:56: Buongiorno [name], la taglia M è giusta?\nBuyer, 09:05: Sono [name], [address]. Meglio la L grazie. [phone], [e-mail]',
      'ORDER\nAmazon Italy · 405-7718203-5519942 · we ship it · to ship · ship by Fri 8 Jan, 12:00\n1 × Storm Touring Jacket, black, size M',
      'SIZE TABLE\nS: chest 92–96 cm\nM: chest 97–102 cm',
      'STOCK HERE\nS 4 · M 0 · L 11',
    ].join('\n\n'))
    for (const secret of ['Marco', 'Provini', 'Inventata', '4567', 'example.test']) expect(text).not.toContain(secret)
  })

  it('the context itself holds no person either: it goes to the browser and into the prompt', () => {
    expect(JSON.stringify(copyContext(input))).not.toMatch(/Marco|Provini|Inventata|4567|example\.test/)
  })

  it('ticked messages and parts; the words say what is really in it', () => {
    const ctx = copyContext(input)
    expect(copyText(ctx, { order: false, sizes: false, stock: false, rules: false }, ['a'])).toBe('CHAT\nShop, 08:56: Buongiorno [name], la taglia M è giusta?')
    expect(copiedWords(ctx)).toBe('Copied: 2 messages + order + size table + stock')
    expect(copiedWords(ctx, ALL_PARTS, ['a'])).toBe('Copied: 1 message + order + size table + stock')
    expect(copiedWords(copyContext({ ...input, order: null, sizes: null }))).toBe('Copied: 2 messages')
  })

  it('an unknown language is not guessed', () => expect(copyContext({ ...input, language: 'und' }).rules).toContain('in the language of the buyer'))

  it('times: today only the hour, else the day; the business clock', () => {
    expect(timeWords(new Date('2027-01-07T07:56:00Z'), now, 'Europe/Rome')).toBe('08:56')
    expect(timeWords(new Date('2026-12-24T07:56:00Z'), now, 'Europe/Rome')).toBe('Thu 24 Dec 2026, 08:56')
  })
})
