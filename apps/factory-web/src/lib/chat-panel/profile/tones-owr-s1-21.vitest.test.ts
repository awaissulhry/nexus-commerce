import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { faceKeyOf as rethreadFaceKeyOf } from '../../record-thread/RecordThread'
import { ChatTonesContext, faceKeyOf, faceTonesOf } from '../../record-thread/parts/list-tones'
import { render } from '../../record-thread/parts/testing'
import { senderTone, SENDER_TONES, tonesFor, type SenderTone } from '../../record-thread/parts/tones'
import { DEMO_PEOPLE, HIDDEN } from './fixtures'
import { faceTone } from './model'
import { FaceTile } from './view/FaceTile'

/**
 * owr-s1-21 — r5-left L5 (look r17 r21 r30; the S1 lead's call 2026-12-01 "one person, one colour"): Otto saw Bianca GREEN in her bubbles
 * and her delete card but BLUE in the group info and her profile. The bubbles keep their list colours (tw- fx2 G-7 `tonesFor`); the faces
 * of a chat's info and of a profile opened from a chat take the colour THAT chat's list gave the person (by face key, parts/list-tones),
 * else the key's own colour, as before.
 */

const bianca = DEMO_PEOPLE.bianca
/** A tone that is NOT Bianca's key colour — what the list gives her when another sender took hers. */
const moved: SenderTone = SENDER_TONES.find((tone) => tone !== senderTone(`USER:${bianca.userId}`))!

describe('owr-s1-21 L5 — a face takes the colour the open chat\'s bubbles gave the person', () => {
  it('faceTone: the chat\'s colour by face key first, else the key\'s own; `you` stays the top bar\'s, a hidden face slate', () => {
    const chat = new Map<string, SenderTone>([[bianca.key, moved]])
    expect(faceTone({ ...bianca, you: false }, chat)).toBe(moved)
    expect(faceTone({ ...bianca, you: false })).toBe(senderTone(`USER:${bianca.userId}`))
    expect(faceTone({ ...bianca, you: false }, null)).toBe(senderTone(`USER:${bianca.userId}`))
    expect(faceTone({ ...bianca, you: false }, new Map([['u:someone-else', moved]]))).toBe(senderTone(`USER:${bianca.userId}`))
    expect(faceTone({ ...bianca, you: true }, chat)).toBe('own')
    expect(faceTone(HIDDEN, new Map([[HIDDEN.key, moved]]))).toBe('slate')
  })

  it('FaceTile reads the panel\'s colours (ChatTonesContext); outside the panel it draws the key\'s own colour', () => {
    const tile = createElement(FaceTile, { face: { ...bianca, you: false }, px: 38 })
    expect(render(createElement(ChatTonesContext.Provider, { value: new Map([[bianca.key, moved]]) }, tile))).toContain(`fw-cpp-face is-38 fw-rt-tone-${moved}`)
    expect(render(tile)).toContain(`fw-cpp-face is-38 fw-rt-tone-${senderTone(`USER:${bianca.userId}`)}`)
  })

  it('faceTonesOf: the list\'s colours by FACE key — the server\'s authorFaceKey first, else USER:<id> → u:<id>; no key, no entry', () => {
    const office = [{ senderKey: 'USER:a1' }, { senderKey: 'USER:b2', authorFaceKey: 'u:b2' }, { senderKey: 'PARTY:c3' }, {}]
    const officeTones = tonesFor(office.map((message) => message.senderKey))
    const byFace = faceTonesOf(office, officeTones)
    expect([...byFace.keys()].sort()).toEqual(['u:a1', 'u:b2'])
    expect(byFace.get('u:a1')).toBe(officeTones.get('USER:a1'))
    // the portal's sender keys are side + name: the face key the server sends is the only bridge
    const portal = [{ senderKey: 'partner~Bianca Brand', authorFaceKey: bianca.key }, { senderKey: 'company~The factory', authorFaceKey: null }]
    const portalTones = tonesFor(portal.map((message) => message.senderKey))
    expect(faceTonesOf(portal, portalTones)).toEqual(new Map([[bianca.key, portalTones.get('partner~Bianca Brand')]]))
  })

  it('faceKeyOf moved to parts/list-tones (RecordThread re-exports the same function)', () => {
    expect(rethreadFaceKeyOf).toBe(faceKeyOf)
    expect(faceKeyOf('USER:x')).toBe('u:x')
    expect(faceKeyOf('PARTY~Anna')).toBeNull()
  })

  it('the wiring (source pins): both lists tell, the panel keeps the shown chat\'s colours and hands them to its body', () => {
    const feed = readFileSync(new URL('../../record-thread/feed/view/Feed.tsx', import.meta.url), 'utf8')
    expect(feed).toContain('if (sinkTones && listContext.tones) sinkTones(faceTonesOf(model.messages, listContext.tones))')
    // the bubbles' own colours are unchanged: the list still draws with `listContext` (tonesFor), the faces only listen
    expect(feed).toContain('tones: tonesFor(model.messages.map((message) => message.senderKey))')
    const partner = readFileSync(new URL('../../record-thread/partner/view/PartnerColumn.tsx', import.meta.url), 'utf8')
    expect(partner).toContain('if (sinkTones) sinkTones(faceTonesOf(feed.map((message) => ({ senderKey: message.senderKey, authorFaceKey: message.source.authorFaceKey })), tones))')
    const panel = readFileSync(new URL('../view/ChatPanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('const chatTones = listTones && listTones.chat === chatText ? listTones.tones : null')
    // one provider around the list, the chat and its facts: small, they stand one at a time; big, side by side
    const inside = panel.slice(panel.indexOf('<ListTonesSinkContext.Provider value={sinkTones}>'), panel.indexOf('</ListTonesSinkContext.Provider>'))
    expect(inside).toContain('<ChatTonesContext.Provider value={chatTones}>')
    expect(inside).toContain('<div className="fw-cp-col is-talk">{body}</div>')
    expect(inside).toContain('{facts}')
    // a list that draws again with the same colours changes nothing (no render loop)
    expect(panel).toContain('was && was.chat === chatText && sameTones(was.tones, tones) ? was : { chat: chatText, tones }')
  })
})
