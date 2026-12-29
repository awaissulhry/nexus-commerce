import { createElement } from 'react'
import { defineDesignScreen } from '../../lib/design/design-screen'
import { DEMO_SITE, onFloor, signedInFrame } from '../frame/fixtures'
import { phoneNavOf } from '../frame/phone-nav'
import { FloorFrameView, type FrameModel } from '../frame/view/FloorFrameView'
import type { CallForMe } from './api'
import type { SentAnswers } from './model'

/** Somebody calls this person: the cards at the top of a team leader's page, with one, two and three calls. Made-up people of a made-up plant. */

const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()
const type = (code: string, kind: 'HELP' | 'MATERIAL' | 'MACHINE' | 'QUALITY', labelEn: string, labelIt: string, ur: string) => ({ code, kind, labelEn, labelIt, labelI18n: { ur } }) as unknown as CallForMe['type']

const call = (id: string, extra: Partial<CallForMe>): CallForMe => ({
  id,
  status: 'SENT',
  type: type('HELP', 'HELP', 'Help', 'Aiuto', 'مدد'),
  group: 'PROBLEM',
  hurt: false,
  place: { told: 'STATION', name: 'Sewing line 2, place 14', maybe: null },
  basket: null,
  note: null,
  by: 'Omar Operator',
  device: null,
  sentAt: minutesAgo(4),
  escalated: false,
  mine: false,
  here: false,
  comers: [],
  rung: 0,
  pressedAt: null,
  again: false,
  before: null,
  closed: null,
  emergency: null,
  ...extra,
})

const MACHINE = call('call-machine', { type: type('MACHINE', 'MACHINE', 'The machine stands still', 'La macchina è ferma', 'مشین رک گئی ہے'), basket: { id: 'basket-1', code: 'BN-DEMO-0466J1-7', name: 'B-0466J1' }, note: 'The needle breaks at every seam.' })
const MATERIAL = call('call-material', { type: type('MATERIAL', 'MATERIAL', 'Material is missing', 'Manca materiale', 'سامان کم ہے'), by: 'Carla Cutter', place: { told: 'STATION', name: 'Cutting table 1', maybe: null }, basket: { id: 'basket-2', code: 'BN-DEMO-0467J1-7', name: 'B-0467J1' }, sentAt: minutesAgo(9), escalated: true })
const QUESTION = call('call-question', { group: 'ASK', type: type('QUESTION', 'HELP', 'A question', 'Una domanda', 'ایک سوال'), by: 'Sana Demo', place: { told: 'STATION', name: 'Packing table 1', maybe: null }, sentAt: minutesAgo(12) })
const HURT = call('call-hurt', { hurt: true, type: type('HURT', 'HELP', 'A person is hurt', 'C’è un ferito', 'کوئی زخمی ہے'), by: 'Quinn Quality', place: { told: 'STATION', name: 'Inspection bench 1', maybe: 'Perhaps at the stairs' }, sentAt: minutesAgo(1), emergency: '112' })
const HURT_TOO = call('call-hurt-2', { ...HURT, id: 'call-hurt-2', by: null, device: 'Tablet at the cutting table', place: { told: 'STATION', name: 'Cutting table 1', maybe: null }, sentAt: minutesAgo(2) })

const frame = (list: readonly CallForMe[], sent: SentAnswers = {}, more: Partial<FrameModel> = {}): { readonly frame: FrameModel } => ({
  frame: signedInFrame('tile.baskets', { operator: { name: 'Tilde Team-leader' }, station: { name: null, site: DEMO_SITE }, device: 'phone', showHome: false, phone: { nav: phoneNavOf({ leader: true, onChain: false, path: '/floor', from: null }), person: 'leader-demo' }, calls: { list, sent, cards: {}, number: '112', unsent: null }, ...more }),
})
const CallsScreen = ({ model }: { readonly model: { readonly frame: FrameModel } }) => createElement(FloorFrameView, { frame: model.frame, onFrame: () => undefined }, createElement('div', { style: { minHeight: 900 } }))

export const designScreen = defineDesignScreen<{ readonly frame: FrameModel }>({
  screen: 'SCR-floor-calls',
  title: 'Floor: somebody calls me',
  view: onFloor(CallsScreen),
  cases: [
    { id: 'one', label: 'One call, with a basket and a note', model: frame([MACHINE]) },
    { id: 'two', label: 'Two calls: the second behind one press', model: frame([MACHINE, MATERIAL]) },
    { id: 'three', label: 'Three calls', model: frame([MATERIAL, MACHINE, QUESTION]) },
    { id: 'hurt', label: 'A person is hurt', model: frame([HURT]) },
    { id: 'hurt-and-call', label: 'A person is hurt, and two more calls', model: frame([HURT, MACHINE, MATERIAL]) },
    { id: 'two-hurt', label: 'Two calls for a person hurt: both whole at once', model: frame([HURT, HURT_TOO]) },
    { id: 'coming', label: 'I go to the first, the second waits', model: frame([{ ...MACHINE, mine: true }, MATERIAL]) },
  ],
})
