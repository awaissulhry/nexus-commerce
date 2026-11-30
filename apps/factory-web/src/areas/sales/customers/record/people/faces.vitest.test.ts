import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../../lib/record-thread/parts/testing'
import { facesOf, faceCountsOf } from './faces'
import type { PersonRow } from './people'
import { PeopleFaces } from '../view/people/PeopleFaces'

/**
 * owr-s2-10 step 2 (O12; prototype rec.js custBody people `.ppl`): ONE People section of faces — the customer's active people and the
 * factory's people given to the customer together; a face opens its small card; the full table sits in ONE closed "More". Made-up data.
 */

const row = (id: string, over: Partial<PersonRow> = {}): PersonRow => ({
  id,
  contact: { id: id.slice(2), name: `Person ${id}`, email: `${id}@example.com`, phone: null, roles: [], language: null, status: 'ACTIVE', version: 1, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' },
  portal: null,
  privacy: null,
  erased: false,
  archived: false,
  left: false,
  mails: [],
  noMail: false,
  approver: false,
  expired: false,
  endsIn: null,
  basisMissing: false,
  usage: null,
  sameName: null,
  ...over,
}) as PersonRow

describe('owr-s2-10 O12 — the People faces', () => {
  it('the customer’s active people first, then the factory’s; archived, left and erased people have no face', () => {
    const faces = facesOf([row('c-1'), row('c-2', { archived: true }), row('c-3', { left: true }), row('c-4', { erased: true })], [{ userId: 'u-9', name: 'Sam Example' }])
    expect(faces.map((face) => [face.key, face.side])).toEqual([['c-1', 'customer'], ['f-u-9', 'factory']])
    expect(faces[0]).toMatchObject({ name: 'Person c-1', email: 'c-1@example.com', role: null, portal: null })
    expect(faces[1]).toMatchObject({ name: 'Sam Example', email: null, portal: null })
    expect(faceCountsOf(faces)).toEqual({ customer: 1, factory: 1 })
    expect(facesOf([], null)).toEqual([])
  })

  it('the section draws a face per person with "role · customer" or "Factory office", and its line counts both sides', () => {
    const faces = facesOf([row('c-1')], [{ userId: 'u-9', name: 'Sam Example' }])
    const html = render(createElement(PeopleFaces, { faces, customer: 'Seed Racing' }))
    expect(html).toContain('Person c-1')
    expect(html).toContain('Contact · Seed Racing')
    expect(html).toContain('Factory office')
    expect(html).toContain('1 people of the customer, 1 of the factory work for this customer.')
    expect(html).toContain('aria-label="Person c-1: open the card"')
  })

  it('the tab: the faces first, the full table and the Factory people card in ONE closed "More"; a people chip opens it', () => {
    const tab = readFileSync(new URL('../view/people/PeopleTab.tsx', import.meta.url), 'utf8')
    expect(tab.indexOf('<PeopleFaces')).toBeLessThan(tab.indexOf('<Disclosure id={PEOPLE_MORE_ID}'))
    expect(tab.indexOf('<Disclosure id={PEOPLE_MORE_ID}')).toBeLessThan(tab.indexOf('<PeopleSection'))
    expect(tab).toContain("if (chip && typeof document !== 'undefined' && SECTION_OF[chip] === 'people') document.getElementById(PEOPLE_MORE_ID)?.setAttribute('open', '')")
    const record = readFileSync(new URL('../CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(record).toContain('factoryPeople={factoryPeople ? factoryPeople.people : null}')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../../../../messages/${locale}/customer-people.json`, import.meta.url), 'utf8')) as { faces: Record<string, unknown> & { portal: Record<string, string> } }
      for (const key of ['title', 'line', 'info', 'none', 'factory', 'contact', 'open', 'noMail', 'noLogin', 'details', 'more']) expect(typeof words.faces[key], `${locale} ${key}`).toBe('string')
      for (const status of ['ACTIVE', 'INVITED', 'SUSPENDED', 'DEACTIVATED']) expect(typeof words.faces.portal[status], `${locale} ${status}`).toBe('string')
    }
  })
})
