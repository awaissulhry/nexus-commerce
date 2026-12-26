/** A save counts what the plan really holds, and names what was left out. */
import { describe, it, expect } from 'vitest'
import { notSponsoredSentence, readSaveAnswer, savePlan } from './planSave'

const sb = (i: number) => ({ id: `sb${i}`, name: `Brand ${i}` })

describe('readSaveAnswer — the save answer, read without trusting its shape', () => {
  it('reads id, members, enabled, added and the left-out campaigns', () => {
    expect(readSaveAnswer({ id: 'g1', members: 3, moved: 0, enabled: true, added: 2, notSponsoredProducts: [sb(1)] }))
      .toEqual({ ok: true, id: 'g1', members: 3, enabled: true, added: 2, leftOut: [sb(1)] })
  })
  it('an answer without the new fields (an older API) leaves them unknown', () => {
    expect(readSaveAnswer({ id: 'g1', members: 3, moved: 0 })).toEqual({ ok: true, id: 'g1', members: 3, enabled: undefined, added: undefined, leftOut: [] })
  })
  it('no id is not a save; junk is ignored', () => {
    expect(readSaveAnswer(null).ok).toBe(false)
    expect(readSaveAnswer({ error: 'boom' }).ok).toBe(false)
    expect(readSaveAnswer({ id: 'g', enabled: 'true', members: '3', notSponsoredProducts: [null, { name: 'x' }, { id: 7 }] }))
      .toEqual({ ok: true, id: 'g', members: undefined, enabled: undefined, added: undefined, leftOut: [{ id: '7', name: '7' }] })
  })
})

describe('a refused save says why, in the words of the API', () => {
  const none = 'None of the 2 campaigns is Sponsored Products: an hourly plan holds those only. Delete the plan instead.'
  it('readSaveAnswer carries the error text; a refusal is not a save', () => {
    expect(readSaveAnswer({ error: none })).toMatchObject({ ok: false, error: none })
    expect(readSaveAnswer({ error: '' }).error).toBeUndefined()
    expect(readSaveAnswer({ error: { code: 1 } }).error).toBeUndefined()
    expect(readSaveAnswer({ id: 'g' }).error).toBeUndefined()
  })
})

describe('notSponsoredSentence — what was left out, named', () => {
  it('says nothing when nothing was left out', () => {
    expect(notSponsoredSentence([])).toBe('')
  })
  it('one, two or three are named', () => {
    expect(notSponsoredSentence([sb(1)])).toBe('"Brand 1" is not a Sponsored Products campaign, so it was left out: hourly bids change Sponsored Products only.')
    expect(notSponsoredSentence([sb(1), sb(2)])).toBe('"Brand 1" and "Brand 2" are not Sponsored Products campaigns, so they were left out: hourly bids change Sponsored Products only.')
    expect(notSponsoredSentence([sb(1), sb(2), sb(3)])).toMatch(/^"Brand 1", "Brand 2" and "Brand 3" are not Sponsored Products campaigns, so they were left out/)
  })
  it('more than three: three names and "and N more"', () => {
    expect(notSponsoredSentence([sb(1), sb(2), sb(3), sb(4), sb(5)])).toMatch(/^"Brand 1", "Brand 2", "Brand 3" and 2 more are not Sponsored Products campaigns/)
  })
})

describe('a new hourly plan with special days', () => {
  const on = { name: 'Evenings', enabled: true }, sale = { name: 'Sale day', enabled: true }, run = async (o: { no?: RegExp; lost?: RegExp; id?: string | null; body?: typeof on } = {}) => {
    const sent: string[] = []; let live: boolean | null = null
    const out = await savePlan(async (method, path, b) => { const body = b as { enabled?: boolean; name?: string }, what = path.endsWith('/events') ? `day ${body.name}` : `${method} ${body.enabled}`; sent.push(what); if (o.no?.test(what)) return { ok: false, status: 409, body: null, error: 'Not this one.' }; if (!path.endsWith('/events')) live = body.enabled ?? live; return o.lost?.test(what) ? { ok: false, status: 0, body: null, error: 'No answer.' } : { ok: true, status: 200, body: { id: 'p' }, error: '' } }, { id: o.id ?? null, body: o.body ?? on, specials: o.id ? [] : [sale] })
    return { sent, live, out }
  }
  it('it starts only when all its special days are there; else it is made, Off, and says why', async () => {
    const good = await run(); expect(good.live).toBe(true); expect(good.sent.at(-1)).toBe('PATCH true'); expect(good.out).toMatchObject({ lost: [], off: null })
    const bad = await run({ no: /day/ }); expect(bad.live).toBe(false); expect(bad.out).toMatchObject({ lost: ['Sale day'], off: 'It is Off until its special days are there' })
    const late = await run({ lost: /PATCH/ }); expect(late.out.off).toMatch(/^Nexus did not say if it is on/); const no = await run({ no: /PATCH/ }); expect(no.live).toBe(false); expect(no.out.off).toBe('It is still Off. Not this one.')
  })
  it('without special days, on Off, and a changed plan: one request, as before', async () => { expect((await run({ id: 'p' })).sent).toEqual(['POST true']); expect((await run({ body: { ...on, enabled: false } })).sent).toEqual(['POST false', 'day Sale day']) })
})
