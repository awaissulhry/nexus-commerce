import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CameraScanner } from '@nexus/ui/floor'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { handCount, takeHandedCount } from '../../tasks/count/handoff'
import { designScreen as COUNT } from '../../tasks/count/fixtures'
import { CountView } from '../../tasks/count/view/CountView'
import { designScreen as MOVE } from '../../tasks/move/fixtures'
import { MoveView } from '../../tasks/move/view/MoveView'
import { FLOOR_NAMESPACES } from '../../tasks/routes'
import { phoneFrame } from '../fixtures'
import { scanGate } from '../model'
import { startWhenItCan } from './PhoneScan'

/** The camera of the warehouse pages on a phone: on by itself, from the thing to its shelf; a label counts once. */

const camera: CameraScanner = { start: () => Promise.resolve(() => undefined) }
const draw = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [...FLOOR_NAMESPACES]) } as never, node))
const move = (id: string, phone: boolean) => draw(createElement(MoveView, { model: { ...(MOVE.cases.find((entry) => entry.id === id)!.model as never as object), ...(phone ? { frame: phoneFrame() } : {}) } as never, camera }))
const count = (id: string, phone: boolean) => draw(createElement(CountView, { model: { ...(COUNT.cases.find((entry) => entry.id === id)!.model as never as object), ...(phone ? { frame: phoneFrame() } : {}) } as never, camera }))
const cameras = (html: string) => html.split('<video').length - 1

describe('the camera of a warehouse page on a phone', () => {
  it('is on at the thing and at its shelf, with no press; a tablet keeps its scan field', () => {
    for (const id of ['scan-what', 'task-card', 'put-away']) expect(cameras(move(id, true)), id).toBe(1)
    for (const id of ['what', 'bin']) expect(cameras(count(id, true)), id).toBe(1)
    expect(move('put-away', true)).not.toContain('nds-floor-scan')
    expect(move('put-away', false)).toContain('nds-floor-scan')
    expect(count('bin', false)).toContain('nds-floor-scan')
  })

  it('is not there where nothing is scanned: the refusal, the numbers, the end', () => {
    expect(cameras(move('refused-blocked', true))).toBe(0)
    expect(cameras(count('differences', true))).toBe(0)
    expect(cameras(count('finished', true))).toBe(0)
  })

  it('a camera whose code did not come for want of a network starts when it is back; one that is refused says so', async () => {
    let back: () => void = () => undefined
    const net = (onLine: boolean) => ({ navigator: { onLine }, addEventListener: (_: string, then: () => void) => void (back = then) }) as never
    let tries = 0
    const start = async () => {
      tries += 1
      if (tries === 1) throw new Error('no code')
      return () => undefined
    }
    const started = startWhenItCan(start, net(false))
    await new Promise((done) => setTimeout(done, 0))
    expect(tries).toBe(1)
    back()
    await started
    expect(tries).toBe(2)
    await expect(startWhenItCan(() => Promise.reject(new Error('not allowed')), net(true))).rejects.toThrow('not allowed')
  })

  it('a label counts once while it stays before the lens, also across a rest: the thing is never read as its own shelf', () => {
    const gate = scanGate()
    expect(gate('LOT-1', false, 0)).toBe(true)
    expect(gate('LOT-1', true, 500)).toBe(false)
    expect(gate('LOT-1', true, 2_800)).toBe(false)
    expect(gate('LOT-1', false, 5_000)).toBe(false)
    expect(gate('A2-1', false, 5_200)).toBe(true)
    expect(gate('A2-1', false, 9_000)).toBe(true)
  })

  it('the thing in hand is never its own shelf, also when its label is still before the lens on the next page', () => {
    const gate = scanGate()
    expect(gate('lot-1', false, 0, 'LOT-1')).toBe(false)
    expect(gate('LOT-1', false, 9_000, 'LOT-1')).toBe(false)
    expect(gate('A2-1', false, 9_100, 'LOT-1')).toBe(true)
    // It is on its shelf and nothing is in hand: the next scan of it counts, once it left the picture.
    expect(gate('LOT-1', false, 9_200, null)).toBe(true)
  })

  it('a count opened from the list says for which count, once', () => {
    handCount('count-1')
    expect(takeHandedCount()).toBe('count-1')
    expect(takeHandedCount()).toBeNull()
  })

  it('a shelf shown while the page still reads is taken as soon as it is ready', () => {
    const gate = scanGate()
    expect(gate('LOT-1', false, 0)).toBe(true)
    expect(gate('A2-1', true, 400)).toBe(false)
    expect(gate('A2-1', false, 700)).toBe(true)
  })
})
