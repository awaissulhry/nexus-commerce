import { readFileSync } from 'node:fs'
import { createElement, isValidElement, type ComponentType, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { HelpStation } from '../help/api'
import { FLOOR_NAMESPACES } from '../routes'

/**
 * Report an incident, pressed: the page itself is drawn (its own container, with a floor that is made up), and its buttons do what they do on
 * the phone. The red button on a phone with no station, then the place: both must reach the office, and the SAME call.
 */

type Press = () => unknown
const { buttons, world } = vi.hoisted(() => ({
  buttons: new Map<string, Press>(),
  world: { station: null as unknown, site: '112', items: [] as unknown[], enqueued: [] as { kind: string; payload: unknown }[], asked: [] as unknown[][], pushed: [] as string[], shown: [] as string[] },
}))
const wordsOf = (node: ReactNode): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(wordsOf).join('') : isValidElement<{ children?: ReactNode }>(node) ? wordsOf(node.props.children) : '')

vi.mock('@nexus/ui/floor', async (original) => {
  const kit = await original<Record<string, unknown>>()
  const seen = (name: string, words: (props: Record<string, unknown>) => ReactNode, press: string) => (props: Record<string, unknown>) => {
    buttons.set(wordsOf(words(props)), () => (props.heldReason ? undefined : (props[press] as Press | undefined)?.()))
    return createElement(kit[name] as ComponentType<Record<string, unknown>>, props)
  }
  const bar = (props: Record<string, unknown>) => {
    for (const action of props.actions as { label: string; heldReason?: string | null; onPress: Press }[]) buttons.set(action.label, () => (action.heldReason ? undefined : action.onPress()))
    return createElement(kit.FloorActionBar as ComponentType<Record<string, unknown>>, props)
  }
  return { ...kit, FloorActionBar: bar, FloorButton: seen('FloorButton', (props) => props.children as ReactNode, 'onClick'), FloorTile: seen('FloorTile', (props) => props.label as ReactNode, 'onPress'), useConfirmFeedback: () => () => undefined }
})
vi.mock('../../FloorApp', async () => {
  const { signedInFrame } = await import('../../frame/fixtures')
  const frame = signedInFrame('tile.incident')
  const { UnsentReports } = await import('./unsent')
  const silent = async () => ({ ok: false as const, problem: { kind: 'unavailable' as const } })
  const unsent = new UnsentReports({ send: silent, read: silent, photo: silent, signedOut: () => undefined })
  const store = {
    unsent,
    get unsentNow() {
      return unsent.getSnapshot()
    },
    api: { get: async (...input: unknown[]) => (world.asked.push(['GET', ...input]), String(input[0]).startsWith('/production/calls/station') ? (world.station ?? { station: null, tiles: [], open: [] }) : {}), request: async (...input: unknown[]) => (world.asked.push(input), {}) },
    me: { worker: { id: 'w-1', displayName: 'Seed Caller' }, device: { id: 'd-1', mode: 'PHONE', station: null }, site: { get emergencyNumber() { return world.site } }, permissions: ['floor.work'] },
    device: null,
    online: true,
    locale: 'en',
    floorLocale: 'en',
    sessionEnded: () => undefined,
    frame: () => ({ frame, onFrame: () => undefined }),
    queue: { enqueue: async (kind: string, payload: unknown) => (world.enqueued.push({ kind, payload }), { clientEventId: 'e-1' }) },
    get queueSnapshot() {
      return { items: world.items, online: true, sending: false }
    },
  }
  return { useFloor: () => store, useFloorRouter: () => ({ push: (path: string) => world.pushed.push(path), replace: () => undefined }) }
})
// What the phone read before: nothing, or the station's calls.
vi.mock('../shared/as-of', () => ({ AsOfMemory: class { get(key: string) { return key === 'station' && world.station ? { value: world.station, asOf: null } : null } keep() {} } }))
vi.mock('../../frame/into-view', () => ({ bringIntoView: (id = 'main-content') => world.shown.push(id) }))
vi.mock('../../../lib/department/use-departments', () => ({ useDepartments: () => ({ departments: [{ id: 'dep-7', no: 7, code: 'STITCH', name: 'Stitching', shortName: 'Stitching', icon: null, tone: 'blue', closed: false }] }) }))

const { FloorIncident } = await import('./Incident')
const { FloorHelp } = await import('../help/Help')
const { HelpView } = await import('../help/view/HelpView')
const { followTaken } = await import('../help/follow')

const draw = (page: ComponentType = FloorIncident): string => {
  buttons.clear()
  return renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: 'en', children: createElement(page) }))).replace(/<!-- -->/g, '')
}
const press = async (words: string): Promise<void> => {
  const button = buttons.get(words)
  expect(button, `a button "${words}" (there are: ${[...buttons.keys()].join(' | ')})`).toBeDefined()
  button!()
  await new Promise((done) => setTimeout(done, 0))
}
const type = { id: 't-safety', kind: 'OTHER' as const, code: 'SAFETY', labelIt: 'Sicurezza', labelEn: 'Safety', labelI18n: {}, icon: null, colour: null }
const outCall = (place: string | null) => ({ id: 'call-1', version: 1, status: 'SENT', open: true, type, station: { id: 's', code: '', name: '' }, saidPlace: { name: place }, line: null, responderTeam: null, note: null, reasonCode: null, requestedQuantity: null, sentAt: new Date().toISOString(), caller: { kind: 'WORKER', name: 'Seed Caller' }, timeline: [], coming: null, heard: { at: 'FLOOR', now: true, names: ['Seed Red'] } }) as unknown as HelpStation['open'][number]
/** The call of this person as the phone's queue holds it. */
const kept = (state: 'waiting' | 'recorded') => ({ clientEventId: 'e-1', seq: 1, kind: 'andon.call.send', payload: { code: 'SAFETY' }, occurredAt: new Date().toISOString(), workerId: 'w-1', deviceId: 'd-1', state, attempts: 0, refusal: null, recordedAt: null, result: state === 'recorded' ? { type: 'HelpCall', id: 'call-1' } : null, numbered: null })
const stationWith = (...open: HelpStation['open'][number][]): HelpStation => ({ station: null, tiles: [], open })

beforeEach(() => {
  Object.assign(world, { station: null, site: '112', items: [], enqueued: [], asked: [], pushed: [], shown: [] })
})

describe('the red button and the place, pressed on the page', () => {
  it('a phone with no station that has read nothing: one press sends the call for a person hurt, and opens no other page', async () => {
    const html = draw()
    expect(html).toContain('href="tel:112"')
    expect(html).not.toContain('Stitching')
    await press('Call for help: Safety')
    expect(world.enqueued).toEqual([{ kind: 'andon.call.send', payload: { code: 'SAFETY' } }])
    expect(world.pushed).toEqual([])
  })

  it('kept on the phone and not at the office: every page says NOT SENT YET, the number of the site, and to call out loud; never that help is called', () => {
    world.items = [kept('waiting')]
    // The number read in this visit, before the one the sign-in said; a phone that has read nothing yet says the sign-in's on every page.
    for (const [read, signIn, number] of [[undefined, '112', '112'], ['1122', '112', '1122'], [undefined, '1122', '1122']] as const) {
      world.site = signIn
      world.station = { ...stationWith(), ...(read ? { emergency: read } : {}) }
      for (const page of [FloorIncident, FloorHelp]) {
        const html = draw(page)
        expect(html).toContain('NOT SENT YET')
        expect(html).toContain(`Call ${number}. Call out loud.`)
        expect(html).not.toMatch(/Help (is )?called|call saved/i)
      }
    }
  })

  it('the department who called stood in last is the first answer, and never taken for granted: the question is where the hurt person is', async () => {
    world.station = { ...stationWith(outCall(null)), stoodAt: 'dep-7' }
    const html = draw()
    for (const words of ['Help is called: Safety.', 'Where is the hurt person?', 'Or somewhere else:']) expect(html, words).toContain(words)
    expect(html).not.toMatch(/Where are you|Still at/)
    await press('In Stitching')
    expect(world.asked.filter(([method]) => method === 'POST')[0]).toMatchObject(['POST', '/production/calls/station/call-1/details', { body: { departmentId: 'dep-7' } }])
    // Said already, or a phone that knows no yesterday: only the question.
    world.station = stationWith(outCall(null))
    expect(draw()).not.toContain('In Stitching')
  })

  it('nobody knows the place: the question and its keys stand right under "help is called", before who has the call and before the names; the number stands above it', () => {
    world.station = stationWith({ ...outCall(null), heard: { at: 'FLOOR', now: false, names: [], phones: null } } as never)
    const html = draw()
    const order = ['>112<', 'Help is called: Safety.', 'Call 112. Call out loud.', 'Where is the hurt person?', 'Stitching', 'Tap the place', 'Nobody has this on the phone now.'].map((words) => [words, html.indexOf(words)] as const)
    for (const [words, at] of order) expect(at, words).toBeGreaterThan(-1)
    expect(order.map(([, at]) => at)).toEqual(order.map(([, at]) => at).toSorted((a, b) => a - b))
    // Somebody has it: nothing to shout. The place is known: who has it stands first again.
    world.station = stationWith(outCall(null))
    expect(draw()).not.toContain('Call out loud.')
  })

  it('"shout for help now" stands until somebody says that they come or the call is over, on this page as on the help page: "seen" in the office takes nothing away', async () => {
    const SHOUT = 'Nobody has answered yet. Shout for help now, and call 112.'
    const long = new Date(Date.now() - 40_000).toISOString()
    const comer = (here: string | null) => ({ by: { kind: 'USER', name: 'Seed Office' }, at: new Date().toISOString(), here })
    const phones = { sent: 2, shown: 2, office: 0, nobody: false }
    const its = (over: object) => stationWith({ ...outCall('Stitching'), sentAt: long, comers: [], heard: { at: 'FLOOR', now: true, names: [], phones }, ...over } as never)
    const { signedInFrame } = await import('../../frame/fixtures')
    const pages = (over: object): string[] => {
      const station = its(over)
      world.station = station
      const model = { frame: signedInFrame('tile.help', { device: 'phone' }), online: true, number: '112', step: { kind: 'call' as const, callId: 'call-1' }, station, asOf: null, queued: [] }
      return [draw(), draw(() => createElement(HelpView, { model }))]
    }
    const shouts = (over: object) => pages(over).map((html) => html.includes(SHOUT))
    expect(shouts({ status: 'SENT' }), 'sent').toEqual([true, true])
    expect(shouts({ status: 'SEEN' }), 'seen, and nobody comes').toEqual([true, true])
    expect(shouts({ status: 'ON_THE_WAY', comers: [comer(null)] }), 'somebody comes').toEqual([false, false])
    expect(shouts({ status: 'ON_THE_WAY', comers: [comer(new Date().toISOString())] }), 'somebody is there').toEqual([false, false])
    // Two minutes after somebody said it nobody is there: the same red line on both pages, and the number that one press rings stands before it on the help page.
    const late = { ...comer(null), at: new Date(Date.now() - 125_000).toISOString() }
    for (const html of pages({ status: 'ON_THE_WAY', comers: [late] })) expect(html).toMatch(/Nobody has come yet\. Shout for help now, and call 112\.[^]*Seed Office is coming|Nobody has come yet\. Shout for help now, and call 112\.[^]*is coming, since 2 min/)
    // No comfort beside it that is not true any more: "someone is on the way" goes from the accident page.
    expect(pages({ status: 'ON_THE_WAY', comers: [comer(null)] })[0]).toContain('Someone is on the way.')
    expect(pages({ status: 'ON_THE_WAY', comers: [late] })[0]).not.toContain('Someone is on the way.')
    for (const html of pages({ status: 'ON_THE_WAY', comers: [late, comer(new Date().toISOString())] })) expect(html).not.toContain('Nobody has come yet.')
    // The only one who came took it back: it is seen, and nobody comes (factory-domain calls/ring hurtStatus).
    expect(shouts({ status: 'SEEN', comers: [] }), 'taken back').toEqual([true, true])
    expect(shouts({ status: 'SOLVED', open: false }), 'over').toEqual([false, false])
    // And one press rings the number, before and after the half minute.
    for (const sentAt of [long, new Date().toISOString()]) for (const html of pages({ status: 'SEEN', sentAt })) expect(html).toContain('href="tel:112"')
    // On the help page before what the phones did, which fills a small screen.
    const help = pages({ status: 'SEEN' })[1]!
    expect(help.indexOf('href="tel:112"')).toBeLessThan(help.indexOf(SHOUT))
    // In its first half minute it is not said yet, seen or not.
    for (const status of ['SENT', 'SEEN']) expect(shouts({ status, sentAt: new Date().toISOString() }), status).toEqual([false, false])
  })

  it('what to do now stands above the question and its keys, which fill the screen of a phone: also when it was only seen, and at once when nobody has it', () => {
    const order = (over: object, words: string) => {
      world.station = stationWith({ ...outCall(null), comers: [], ...over } as never)
      const html = draw()
      expect(html.split(words), words).toHaveLength(2)
      expect(html.indexOf('Help is called: Safety.'), words).toBeLessThan(html.indexOf(words))
      expect(html.indexOf(words), words).toBeLessThan(html.indexOf('Where is the hurt person?'))
    }
    const long = new Date(Date.now() - 40_000).toISOString()
    const reached = { at: 'FLOOR', now: true, names: [], phones: { sent: 2, shown: 2, office: 0, nobody: false } }
    const nobody = { at: 'FLOOR', now: false, names: [], phones: null }
    for (const status of ['SENT', 'SEEN']) {
      order({ status, sentAt: long, heard: reached }, 'Nobody has answered yet. Shout for help now, and call 112.')
      order({ status, heard: { ...reached, phones: { sent: 0, shown: 0, office: 1, nobody: false } } }, 'Shout for help now, and call 112.')
      order({ status, heard: nobody }, 'Call 112. Call out loud.')
      expect(draw(), status).toContain('Nobody has this on the phone now.')
    }
  })

  it('seen, and nobody comes: it is said once that it was seen, and what the phones did stays', () => {
    world.station = stationWith({ ...outCall('Stitching'), status: 'SEEN', comers: [], heard: { at: 'FLOOR', now: true, names: [], phones: { sent: 2, shown: 2, office: 0, nobody: false } } } as never)
    const html = draw()
    expect(html).toContain('Help is called: Safety. Someone has seen it.')
    expect(html).not.toContain('Somebody has seen it.')
    expect(html).toContain('Nobody has said yet that they come.')
  })

  it('before the press the red button stands above the names of the first aiders', () => {
    const html = draw()
    expect(html.indexOf('Call for help: Safety')).toBeGreaterThan(-1)
    expect(html.indexOf('Call for help: Safety')).toBeLessThan(html.search(/first aider/i))
  })

  it('the question has the width of the page: it is measured by its own width, which a row that wraps does not give', () => {
    expect(readFileSync(new URL('../help/help.css', import.meta.url), 'utf8')).toMatch(/\.fw-hp-where \{[^}]*container: fw-hp-where \/ inline-size;[^}]*inline-size: 100%;/)
  })

  it('then the place: the tap reaches the same call, and nothing else', async () => {
    // What the phone reads once the office has the call: this one, and another person's.
    world.station = stationWith({ ...outCall(null), id: 'call-of-another', type: { ...type, id: 't-material', code: 'MATERIAL' } } as never, outCall(null))
    const html = draw()
    expect(html).toContain('Help is called: Safety.')
    expect(html).toContain('Sent to Seed Red. Not seen yet.')
    await press('Stitching')
    const writes = world.asked.filter(([method]) => method === 'POST')
    // The call gets its place, and only the call: it is where the hurt person is. This phone may stand somewhere else.
    expect(writes.map(([, path]) => path)).toEqual(['/production/calls/station/call-1/details'])
    expect(writes[0]).toMatchObject(['POST', '/production/calls/station/call-1/details', { body: { departmentId: 'dep-7' } }])
    expect(world.enqueued).toEqual([])
    // Who comes is in view after it, not the empty foot of the page.
    expect(world.shown).toEqual(['fw-in-hurt-state'])
    // And the page reads the station again, so the place shows.
    expect(world.asked.some(([method, path]) => method === 'GET' && path === '/production/calls/station')).toBe(true)
  })

  it('pressed by mistake: one press never silences the call of a person hurt, it asks first', async () => {
    world.station = stationWith(outCall('Stitching'))
    draw()
    await press('By mistake')
    expect(world.enqueued).toEqual([])
  })

  it('somebody else closed the call: the page says who, and the red button is there again; never that help is called', async () => {
    world.items = [kept('recorded')]
    for (const by of ['LEADER', 'OFFICE', 'FIRST_AIDER', 'HERE'] as const) {
      world.station = { ...stationWith(), closedHurt: { id: 'call-1', by } }
      const html = draw()
      expect(html, by).toMatch(/closed this call/)
      expect(html, by).toContain('Still hurt? Press again.')
      expect(html, by).not.toMatch(/Help (is )?called/)
      world.enqueued = []
      await press('Call for help: Safety')
      expect(world.enqueued, by).toEqual([{ kind: 'andon.call.send', payload: { code: 'SAFETY' } }])
    }
    // Closed by the person themself: nothing to say, the red button is ready.
    world.station = { ...stationWith(), closedHurt: { id: 'call-1', by: 'YOU' } }
    expect(draw()).not.toContain('closed this call')
    expect(buttons.has('Call for help: Safety')).toBe(true)
    // The page of that call says the same, with the same button.
    const { signedInFrame } = await import('../../frame/fixtures')
    const model = { frame: signedInFrame('tile.help', { device: 'phone' }), online: true, number: '112', step: { kind: 'call' as const, callId: 'call-1' }, station: { ...stationWith(), closedHurt: { id: 'call-1', by: 'LEADER' as const } }, asOf: null, queued: [] }
    expect(draw(() => createElement(HelpView, { model }))).toMatch(/A team leader closed this call\.[^]*Still hurt\? Press again\./)
    expect(buttons.has('A person is hurt: call for help')).toBe(true)
  })

  it('an old call that nobody closed is no help of today: no "help is called", the red button is there, and its press goes out', async () => {
    const long = { ...outCall('Stitching'), status: 'ON_THE_WAY' as const, caller: { kind: 'WORKER' as const, name: 'Seed Caller' }, comers: [{ by: { kind: 'WORKER' as const, name: 'Seed Line' }, at: '2026-01-05T08:00:00.000Z', here: null }] }
    // Said by the office, or counted here from the last sign of life while there is no network.
    for (const old of [{ old: true }, { old: false, aliveAt: new Date(Date.now() - 31 * 60_000).toISOString() }]) {
      world.station = stationWith({ ...long, ...old } as never)
      const html = draw()
      expect(html).not.toMatch(/Help is called|on the way/)
      world.enqueued = []
      await press('Call for help: Safety')
      expect(world.enqueued).toEqual([{ kind: 'andon.call.send', payload: { code: 'SAFETY' } }])
    }
  })

  it('who comes is said as it is, since when and not there yet; and the person may call everybody again', async () => {
    const at = new Date(Date.now() - 3 * 60_000 - 5_000).toISOString()
    world.station = stationWith({ ...outCall('Stitching'), status: 'ON_THE_WAY', aliveAt: at, comers: [{ by: { kind: 'WORKER', name: 'Seed Line' }, at, here: null }, { by: { kind: 'USER', name: null }, at, here: at }] } as never)
    const html = draw()
    expect(html).toContain('Seed Line is coming, since 3 min. Not there yet.')
    expect(html).toContain('The office is there.')
    await press('Call again: it rings once more')
    expect(world.enqueued).toEqual([{ kind: 'andon.call.send', payload: { code: 'SAFETY', again: true } }])
  })

  it('pressed by mistake: it asks once, because the press ends a call that somebody may be coming to', async () => {
    world.station = stationWith(outCall('Stitching'))
    draw()
    await press('By mistake')
    expect(world.enqueued).toEqual([])
    const ask = readFileSync(new URL('../../calls/view/AskMistake.tsx', import.meta.url), 'utf8')
    expect(ask).toMatch(/onClick=\{\(\) => setAsks\(false\)\}>\s*\{fw\('alone\.noMistake'\)\}[^]*onClick=\{onYes\}>\s*\{fw\('alone\.yesMistake'\)\}/)
  })

  it('another person is hurt: a call of its own, that says so, whatever call of theirs is out', async () => {
    world.station = stationWith({ ...outCall('Stitching'), sentAt: new Date(Date.now() - 60_000).toISOString() } as never)
    draw()
    await press('Another person is hurt: call for them too')
    expect(world.enqueued).toEqual([{ kind: 'andon.call.send', payload: { code: 'SAFETY', another: true } }])
  })

  it('no network, and the first call still waits: another person hurt is kept too, once the first press is no double tap any more; the page counts them', async () => {
    const waits = (id: string, secondsAgo: number) => ({ ...kept('waiting'), clientEventId: id, occurredAt: new Date(Date.now() - secondsAgo * 1000).toISOString() })
    world.items = [waits('e-0', 5)]
    expect(draw()).toContain('One moment: you have only just pressed.')
    await press('Another person is hurt: call for them too')
    expect(world.enqueued).toEqual([])
    world.items = [waits('e-0', 60)]
    expect(draw()).toMatch(/NOT SENT YET[^]*Another person is hurt: call for them too/)
    await press('Another person is hurt: call for them too')
    expect(world.enqueued).toEqual([{ kind: 'andon.call.send', payload: { code: 'SAFETY', another: true } }])
    world.items = [waits('e-0', 60), waits('e-1', 5)]
    expect(draw()).toContain('2 calls wait here, one for each person.')
  })

  it('"By mistake" that was refused, because the call was pressed again since: the page says so, and the call stands there as open', () => {
    world.station = stationWith(outCall('Stitching'))
    expect(draw()).not.toContain('They called again.')
    world.items = [{ ...kept('recorded'), clientEventId: 'e-9', kind: 'andon.call.answer', payload: { callId: 'call-1', step: 'CANCELLED' }, state: 'refused', refusal: { code: 'CALLED_AGAIN', message: '', fix: null } }]
    expect(draw()).toMatch(/Help is called: Safety\.[^]*They called again\. Look at the hurt person first\./)
  })

  it('the place is told: it is not asked again', () => {
    world.station = stationWith(outCall('Stitching'))
    draw()
    expect(buttons.has('Stitching')).toBe(false)
    expect(buttons.has('Call for help: Safety')).toBe(false)
  })

  it('"Follow the call" opens that very call: who has it, and no list of whom to call; Back is the red button again', async () => {
    const other = { ...outCall('Cutting'), id: 'call-of-another', type: { ...type, id: 't-material', code: 'MATERIAL' } } as never
    const tile = { type: { ...type, id: 't-material', code: 'MATERIAL', labelEn: 'Material' }, open: null } as never
    world.station = { ...stationWith(other, outCall('Stitching')), tiles: [tile] }
    draw()
    await press('Follow the call')
    expect(world.pushed).toEqual(['/floor/help'])
    const card = draw(FloorHelp)
    expect(card).toContain('Sent to Seed Red. Not seen yet.')
    expect(card).not.toContain('Who do you need?')
    expect(buttons.has('Material')).toBe(false)
    expect(world.enqueued).toEqual([])
    await press('Back')
    expect(world.pushed).toEqual(['/floor/help', '/floor/incident'])
    // Opened by itself later, the help screen is the list again (its effects do not run here: the screen took the call).
    followTaken()
    expect(draw(FloorHelp)).not.toContain('Sent to Seed Red. Not seen yet.')
  })
})

describe('a report without a name that waits, opened from the line of another page', () => {
  const held = async () => {
    const { useFloor } = await import('../../FloorApp')
    const { EMPTY_DRAFT } = await import('./model')
    const { unsent } = useFloor()
    const draft = { ...EMPTY_DRAFT, kind: 'HAZARD' as const, where: { kind: 'elsewhere' as const }, place: 'Made-up corner', withoutName: true }
    unsent.add({ id: 'key-1', person: 'w-1', draft, body: { kind: 'HAZARD', place: 'Made-up corner', anonymous: true } as never }, false)
    unsent.ask('key-1')
    return unsent
  }

  it('the page shows it, not an empty form, and says that every page is free now; "Do not send" takes it out of the book', async () => {
    const unsent = await held()
    const drawn = draw()
    for (const words of ['Not sent yet', 'you can go on working on any page', 'If the app is closed, it is lost.', 'Send with my name instead']) expect(drawn, words).toContain(words)
    await press('Do not send')
    expect([unsent.getSnapshot().reports, world.pushed]).toEqual([[], ['/floor']])
  })

  it('with the name instead: it goes into the queue once, with what was written, and never without the name after that', async () => {
    const unsent = await held()
    draw()
    await press('Send with my name instead')
    expect(world.enqueued).toMatchObject([{ kind: 'safety.incident.report', payload: { kind: 'HAZARD', place: 'Made-up corner' } }])
    expect(JSON.stringify(world.enqueued)).not.toContain('anonymous')
    expect(unsent.of('key-1')).toBeNull()
    await press('Send with my name instead')
    expect(world.enqueued).toHaveLength(1)
  })
})
