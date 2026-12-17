import { describe, expect, it } from 'vitest'
import { certificates } from './sources/certificates'
import { complianceClaims } from './sources/compliance-claims'
import { complianceDeclarations } from './sources/compliance-declarations'
import { labels } from './sources/labels'
import { register } from './sources/register'

/** N33 — the files of Compliance ask what their screen asks: the filter bar, the saved row and the older words of a link. */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const ask = (source: { query(address: URLSearchParams): unknown }, address: string) => source.query(new URLSearchParams(address))
const WRONG = /one of its filters is not known/

describe('N33: the files of Compliance', () => {
  it('certificates: the older kind and the bar, as one; every view the page has', () => {
    expect(ask(certificates, `kind=GLOVE&f=product:${ID}`)).toMatchObject({ f: `product:${ID};kind:GLOVE` })
    expect(() => ask(certificates, 'f=colour:RED')).toThrow(WRONG)
  })
  it('labels: the bar; the view worked out on the page says it has no file, and is never written as every label', () => {
    expect(ask(labels, 'view=artwork&f=language:de')).toMatchObject({ view: 'artwork', f: 'language:de' })
    expect(() => ask(labels, 'view=translations')).toThrow(/no file yet/)
    expect(() => ask(labels, 'f=status:LOST')).toThrow(WRONG)
  })
  it('declarations: the older words of a link, the tile and the bar, as one; the product of the bar is never dropped', () => {
    expect(ask(complianceDeclarations, `kind=USER_INFORMATION&language=de&f=product:${ID}`)).toEqual({ f: `product:${ID};kind:USER_INFORMATION;language:de` })
    expect(ask(complianceDeclarations, 'tile=drafts&f2=language:fr')).toEqual({ f: 'status:DRAFT' })
    expect(ask(complianceDeclarations, 'tile=supersededIn30Days&q=JKT')).toEqual({ f: undefined, recent: 'SUPERSEDED', q: 'JKT' })
    expect(() => ask(complianceDeclarations, 'f=status:LATE')).toThrow(WRONG)
  })
  it('PPE register: every view of the page (a notice due, a recall in progress), the search and the bar; a view’s own risk wins', () => {
    expect(ask(register, `view=notices&risk=NO&kind=RECALL&q=sleeve&f=product:${ID}`)).toEqual({ view: 'notices', f: `product:${ID};kind:RECALL`, q: 'sleeve' })
    expect(ask(register, 'view=recalls')).toEqual({ view: 'recalls' })
    expect(ask(register, 'status=CLOSED&risk=NO')).toEqual({ f: 'status:CLOSED;risk:NO' })
    expect(() => ask(register, 'f=kind:LOST')).toThrow(WRONG)
  })
  it('claims: the rows, the bar and the search', () => {
    expect(ask(complianceClaims, `state=all&q=pfas&f=product:${ID};state:DRAFT,RETIRED`)).toEqual({ state: 'all', q: 'pfas', f: `product:${ID};state:DRAFT,RETIRED` })
    expect(() => ask(complianceClaims, 'f=state:LOST')).toThrow(WRONG)
  })
})
