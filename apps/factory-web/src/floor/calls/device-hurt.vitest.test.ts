import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { heldFor, HOLDS } from '../frame/same-place'
import { WindowHelp } from '../frame/view/WindowHelp'
import { agedState, makesCall, type DeviceHurt, type DeviceHurtState } from './use-device-hurt'
import { DeviceHurtCard, saysOf } from './view/DeviceHurtCard'
import { DeviceHurtSaid } from './view/DeviceHurtSaid'

/** The red button where nobody is signed in, and what it says after the press: never more than is true, and no name of anybody. */
const draw = (hurt: Partial<DeviceHurt>, locale: 'en' | 'it' | 'ur' = 'en', below = false) =>
  renderToString(
    createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-calls', 'floor-help', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale, children: createElement(DeviceHurtCard, { below, number: '1122', hurt: { state: null, unsent: null, failed: false, telling: null, rests: false, press: () => undefined, another: () => undefined, place: async () => true, mistake: async () => true, ...hurt } }) })),
  ).replace(/<!-- -->/g, '')
const IDLE: DeviceHurt = { state: null, unsent: null, failed: false, press: () => undefined, another: () => undefined, place: async () => true, mistake: async () => true, telling: null, rests: false }
const state = (extra: Partial<DeviceHurtState>): DeviceHurtState => ({ emergency: '1122', calls: [], departments: [], closed: null, ...extra })
const call = (extra: object = {}): DeviceHurtState['calls'][number] => ({ id: 'c', status: 'SENT', minutes: 0, heard: true, comers: [], place: null, asksPlace: false, changesPlace: false, mistake: false, ...extra })

describe('a person is hurt and nobody is signed in', () => {
  it('the red button and the number are there with nothing read and no network', () => {
    const html = draw({})
    expect(html).toMatch(/<button[^>]*danger[^>]*>[^]*A person is hurt: call for help/)
    expect(html).toContain('Call 1122 too.')
    expect(html).not.toMatch(/Help is called/)
  })

  it('pressed and not at the office yet, or not kept at all: NOT SENT YET, never that help is called', () => {
    for (const hurt of [{ unsent: 'saved' as const }, { unsent: 'sending' as const }, { failed: true }]) {
      const html = draw(hurt)
      expect(html).toContain('NOT SENT YET')
      expect(html).toContain('Call 1122. Call out loud.')
      expect(html).not.toMatch(/Help is called/)
    }
    // One that could not even be kept does not go by itself.
    expect(draw({ failed: true })).toContain('It did not go. Press again.')
    expect(draw({ failed: true })).not.toContain('goes by itself')
  })

  it('no network: another person hurt is kept beside the call that waits; while it is on its way there is no such button yet', () => {
    expect(draw({ unsent: 'saved', unsentCount: 2 })).toMatch(/NOT SENT YET[^]*2 calls wait here, one for each person\.[^]*Another person is hurt: call for them too/)
    expect(draw({ unsent: 'saved', rests: true })).toContain('One moment: you have only just pressed.')
    expect(draw({ unsent: 'sending' })).not.toContain('Another person is hurt')
    expect(draw({ unsent: 'saved', unsentCount: 1 })).not.toContain('calls wait here')
  })

  it('out: who comes is counted and not named; nobody has it: it says so; pressed again it calls again', () => {
    expect(draw({ state: state({ calls: [call()] }) })).toMatch(/Help is called\.[^]*Sent to people who can help[^]*Call again: it rings once more/)
    expect(draw({ state: state({ calls: [call({ heard: false })] }) })).toContain('Nobody has this on the phone now.')
    const html = draw({ state: state({ calls: [call({ comers: [{ minutes: 3, here: false }, { minutes: 5, here: true }] })] }) })
    expect(html).toContain('Somebody is coming, since 3 min. Not there yet.')
    expect(html).toContain('Somebody is there.')
  })

  it('somebody said that they come, and two minutes later nobody is there: what to do now, before who said it, in the three languages; not when one is there', () => {
    const came = (comers: { minutes: number; here: boolean }[], locale: 'en' | 'it' | 'ur' = 'en') => draw({ state: state({ calls: [call({ status: 'ON_THE_WAY', minutes: 6, comers })] }) }, locale)
    expect(came([{ minutes: 1, here: false }])).not.toContain('Shout')
    expect(came([{ minutes: 2, here: false }])).toMatch(/Call 1122 too\.[^]*Nobody has come yet\. Shout for help now, and call 1122\.[^]*Somebody is coming, since 2 min\. Not there yet\.[^]*Is somebody with you already\? They press “I am here”\./)
    expect(came([{ minutes: 1, here: false }])).not.toContain('Is somebody with you already')
    expect(came([{ minutes: 5, here: false }, { minutes: 0, here: false }])).toContain('Nobody has come yet.')
    expect(came([{ minutes: 5, here: false }, { minutes: 3, here: true }])).not.toContain('Shout')
    expect(came([{ minutes: 2, here: false }], 'it')).toContain('Non è ancora arrivato nessuno.')
    expect(came([{ minutes: 2, here: false }], 'ur')).toContain('ابھی تک کوئی نہیں پہنچا۔')
  })

  it('with no network the minutes go on: nobody waits for ever for who said that they come', () => {
    const read = state({ calls: [call({ status: 'ON_THE_WAY', minutes: 1, comers: [{ minutes: 0, here: false }] })] })
    expect(agedState(read, 59_000)).toBe(read)
    const later = agedState(read, 125_000)
    expect(later.calls[0]).toMatchObject({ minutes: 3, comers: [{ minutes: 2, here: false }] })
    expect(draw({ state: later })).toContain('Nobody has come yet.')
    // What it says changed: the card comes back to the top of its window, where the red line is.
    expect(saysOf(later.calls)).not.toBe(saysOf(agedState(read, 65_000).calls))
    expect(saysOf(agedState(read, 65_000).calls)).toBe(saysOf(read.calls))
  })

  it('over the keys of a PIN: the few words turn red when nobody came', () => {
    const bar = (comers: { minutes: number; here: boolean }[]) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor-calls']) }, createElement(DeviceHurtSaid, { hurt: { ...IDLE, state: state({ calls: [call({ comers })] }) } })))
    expect(bar([{ minutes: 1, here: false }])).toMatch(/data-tone="success"[^]*Help is called/)
    expect(bar([{ minutes: 2, here: false }])).toMatch(/data-tone="danger"[^]*Nobody has come yet/)
  })

  it('closed by somebody: who, as a role, and the red button again; in the three languages', () => {
    expect(draw({ state: state({ closed: { id: 'c', by: 'LEADER' } }) })).toMatch(/Call 1122 too\.[^]*A team leader closed this call\.[^]*A person is hurt: call for help/)
    expect(draw({ state: state({ calls: [call()] }) }, 'it')).toContain('L’aiuto è stato chiamato.')
    expect(draw({ state: state({ calls: [call()] }) }, 'ur')).toContain('مدد بلا لی گئی ہے۔')
  })

  it('its red button is never held in a window, in every state; the one for ANOTHER person has its own rest', () => {
    const marked = (html: string) => [...html.matchAll(/<button[^>]*data-to-help="true"[^>]*>[^]*?<\/button>/g)].map(([button]) => button.replace(/<[^>]+>/g, ''))
    expect(marked(draw({}))).toEqual(['A person is hurt: call for help'])
    expect(marked(draw({}, 'en', true))).toEqual(['A person is hurt: call for help'])
    expect(marked(draw({ failed: true }))).toEqual(['A person is hurt: call for help'])
    expect(marked(draw({ state: state({ closed: { id: 'c', by: 'LEADER' } }) }))).toEqual(['A person is hurt: call for help'])
    const out = marked(draw({ state: state({ calls: [call()] }) }))
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('Call again')
    // Help in the head of a window is the way to it.
    expect(renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor']) }, createElement(FloorWordsProvider, { locale: 'en', children: createElement(WindowHelp, { onPress: () => undefined }) })))).toContain('data-help="true"')
  })

  it('closed by somebody, pressed again, and it could not go: the card says so first, and never only that the call was closed', () => {
    const html = draw({ failed: true, state: state({ closed: { id: 'c', by: 'LEADER' } }) })
    expect(html).toMatch(/NOT SENT YET[^]*It did not go\. Press again\.[^]*Call 1122 too\.[^]*A team leader closed this call\.[^]*A person is hurt: call for help/)
    expect(draw({ state: state({ closed: { id: 'c', by: 'LEADER' } }) })).not.toContain('NOT SENT YET')
  })

  it('after "Yes, it was a mistake" the red button that comes back stands where acts are done: the second tap of the same hand calls nobody again', () => {
    expect(draw({ state: state({ closed: { id: 'c', by: 'HERE' } }) })).toMatch(/^<section class="fw-calls"[^>]*>[^]*data-to-help="true"[^]*<\/section>$/)
    expect(HOLDS.split(', ')).toContain('.fw-calls')
    // It begins at the top of the window too, where the number stands.
    expect(readFileSync(new URL('./view/DeviceHurtCard.tsx', import.meta.url), 'utf8').match(/<section ref=\{card\}/g)).toHaveLength(2)
    const back = { name: 'A person is hurt: call for help', left: 20, top: 400, right: 370, bottom: 470, acts: true }
    expect(heldFor({ x: 200, y: 430, at: 0, name: 'Yes, it was a mistake' }, back, 2_900)).toBeGreaterThan(0)
    expect(heldFor({ x: 200, y: 430, at: 0, name: 'Yes, it was a mistake' }, back, 3_000)).toBe(0)
  })

  it('the place is asked after the call from a device at no station, and said once it is known', () => {
    const departments = [{ id: 'd1', number: 1, name: 'Pattern', shortName: 'Pattern', tone: 'cyan', icon: 'shirt', nameI18n: { it: 'Cartamodello' } }]
    const html = draw({ state: state({ calls: [call({ asksPlace: true })], departments }) })
    expect(html).toMatch(/Help is called\.[^]*Where is the hurt person\?[^]*Pattern/)
    expect(draw({ state: state({ calls: [call({ asksPlace: true })], departments }), telling: { callId: 'c', state: 'failed' } })).toMatch(/Where is the hurt person\?[^]*role="alert"/)
    // Another call's trouble is not said here.
    expect(draw({ state: state({ calls: [call({ asksPlace: true })], departments }), telling: { callId: 'd', state: 'failed' } })).not.toContain('role="alert"')
    // The question closes only when the place went.
    expect(readFileSync(new URL('./view/DeviceHurtCard.tsx', import.meta.url), 'utf8')).toMatch(/hurt\.place\(call\.id, action\.departmentId\)\.then\(\(went\) => \(went \? setAsks\(null\)/)
    // Kept in the company's language, read in the one of the page.
    const known = draw({ state: state({ calls: [call({ place: 'Cartamodello', changesPlace: true })], departments }) })
    expect(known).toContain('They read: near Pattern.')
    expect(known).not.toContain('Where is the hurt person?')
    // A wrong tap can be put right; the place of a tablet at its station cannot be wrong.
    expect(known).toContain('Not there? Change')
    expect(draw({ state: state({ calls: [call()] }) })).not.toContain('Not there?')
  })

  it('nobody signed in: from the first minute on it says what to do while nobody comes, whoever has it on a screen; not before, and not when somebody comes', () => {
    const SHOUT = 'Nobody has answered yet. Shout for help now, and call'
    const says = (extra: object) => draw({ state: state({ calls: [call(extra)] }) }).includes(SHOUT)
    expect([says({ minutes: 0 }), says({ minutes: 1 }), says({ minutes: 10, heard: false }), says({ minutes: 10, comers: [{ minutes: 0, here: false }] })]).toEqual([false, true, true, false])
  })

  it('pressed by mistake: it is taken back here in its first minutes, and only then', () => {
    expect(draw({ state: state({ calls: [call({ mistake: true })] }) })).toContain('By mistake: stop this call')
    expect(draw({ state: state({ calls: [call()] }) })).not.toContain('By mistake')
    // It ends a call that somebody may be coming to, so the button only asks; "No" stands first.
    const card = readFileSync(new URL('./view/DeviceHurtCard.tsx', import.meta.url), 'utf8')
    expect(card.match(/hurt\.mistake\(/g)).toHaveLength(1)
    expect(card).toMatch(/alone\.askMistake[^]*alone\.noMistake[^]*hurt\.mistake\(call\.id\)[^]*alone\.yesMistake/)
    for (const locale of ['en', 'it', 'ur']) for (const key of ['alone.askMistake', 'alone.noMistake', 'alone.yesMistake', 'alone.change']) expect(messagesFor(locale as 'en', ['floor-calls'])['floor-calls']?.[key], `${locale} ${key}`).toBeTruthy()
  })

  it('a new state is what somebody who waits must read: who comes, who has it, the place, a call more; never the minutes alone', () => {
    const one = call({ minutes: 1 })
    expect(saysOf([call({ minutes: 9 })])).toBe(saysOf([one]))
    for (const next of [[call({ comers: [{ minutes: 0, here: false }] })], [call({ heard: !one.heard })], [call({ place: 'Packing' })], [one, call({ id: 'd' })], []]) expect(saysOf(next)).not.toBe(saysOf([one]))
    expect(saysOf([call({ comers: [{ minutes: 0, here: false }] })])).not.toBe(saysOf([call({ comers: [{ minutes: 0, here: true }] })]))
  })

  it('another person hurt at the same tablet has a call of their own, and never reads the first one as theirs', () => {
    const own = 'Another person is hurt: call for them too'
    // "Call again" rings the call that is open, so this button stands beside it from the first moment.
    for (const first of [call(), call({ minutes: 1 }), call({ comers: [{ minutes: 0, here: true }] })]) expect(draw({ state: state({ calls: [first] }) })).toContain(own)
    // A moment after a call went out a press would be taken for its second tap: the button waits and says why.
    expect(draw({ state: state({ calls: [call({ minutes: 1 })] }), rests: true })).toMatch(/aria-disabled="true"[^>]*aria-description="One moment[^]*One moment: the last call has only just gone out\./)
    const two = draw({ state: state({ calls: [call({ minutes: 6, comers: [{ minutes: 5, here: true }] }), call({ id: 'd', minutes: 1, heard: false })] }) })
    expect(two.match(/Help is called\./g)).toHaveLength(2)
    expect(two).toMatch(/6 min ago[^]*Somebody is there\.[^]*1 min ago[^]*Nobody has this on the phone now\./)
  })

  it('under the notice of somebody else\'s call it is one small button under a line of its own; its own open call stands there in full', () => {
    const below = (hurt: Partial<DeviceHurt>) => draw(hurt, 'en', true)
    expect(below({})).toMatch(/fw-calls-below[^]*size-md[^]*A person is hurt/)
    for (const words of ['size-lg', '1122']) expect(below({}), words).not.toContain(words)
    expect(below({ state: state({ calls: [call()] }) })).not.toContain('fw-calls-below')
    expect(below({ failed: true })).toContain('1122')
  })

  it('"Call again" makes no new call, so another person need not wait for it; a press that makes one is waited for', () => {
    expect(makesCall(false, [])).toBe(true)
    expect(makesCall(true, [{ minutes: 5 }])).toBe(true)
    expect(makesCall(false, [{ minutes: 5 }])).toBe(false)
    // An old call never answers a press of now: it makes a new one.
    expect(makesCall(false, [{ minutes: 31 }])).toBe(true)
  })

  it('stands on every page of the floor while nobody is signed in', () => {
    const app = readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')
    // Also for a new person who must choose their PIN first: they may do nothing else yet, and Help leads back to the PIN.
    expect(app).toContain('const alone = device !== null && (me === null || me.pinMustChange)')
    expect(app).toContain('deviceHurt: alone ?')
    expect(readFileSync(new URL('../frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')).toContain('<DeviceHurtCard')
  })
})
