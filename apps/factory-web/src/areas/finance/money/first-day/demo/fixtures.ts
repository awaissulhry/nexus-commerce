import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import { inShell, TODAY, uid } from '../../../_demo/fixtures'
import type { OldList, OldRow } from '../api'
import { emptyRow, FIRST_DAY_PATH, withRoom, type Typed } from '../model'
import { FirstDayView, type FirstDayModel } from '../view/FirstDayView'

/** What was open on the first day. Every name, number and amount is made up. */
const old = (n: number, name: string, number: string, day: string, due: string | null, amount: number, over: Partial<OldRow> = {}): OldRow => ({ id: uid('7171', n), party: { id: uid('7272', n), name }, number, day, due, currency: 'EUR', state: 'OPEN', mayGoOut: true, amount, openAmount: amount, ...over })
const KNOWN = [
  { id: uid('7272', 1), name: 'Demo Racing S.r.l.', called: 'Demo Racing', currency: 'EUR' },
  { id: uid('7272', 2), name: 'Demo Riders GmbH', called: null, currency: 'EUR' },
  { id: uid('7272', 4), name: 'Demo Motorcycle Outfitters Inc.', called: null, currency: 'USD' },
]
export const LIST: OldList = {
  items: [
    old(1, 'Demo Racing', '2026/118', '2026-08-14', '2026-10-14', 366_000),
    old(2, 'Demo Riders GmbH', '2026/131', '2026-09-02', null, 120_000, { openAmount: 45_000, mayGoOut: false }),
    old(3, 'Demo Motorsport und Schutzkleidung Vertriebsgesellschaft mbH', '2026/0140-BIS', '2026-09-20', '2026-11-20', 98_050, { openAmount: 0, state: 'DONE', mayGoOut: false }),
  ],
  currency: 'EUR',
  known: KNOWN,
  may: { write: true, newOnes: true },
}
const typed = (over: Partial<Typed>): Typed => ({ ...emptyRow(), ...over })
export const ROWS: Typed[] = withRoom([
  typed({ who: 'Demo Racing', number: '2026/152', day: '3/10/2026', due: '3/12/2026', amount: '1.250,50' }),
  typed({ who: 'Demo Nuova Moto', number: '44', day: '12.10.26', amount: '900' }),
  typed({ who: 'Demo Motorcycle Outfitters Inc.', number: '2026/160', day: '5/10/2026', amount: 'USD 1.000,00' }),
])
const MODEL: FirstDayModel = { side: 'CUSTOMER', sides: ['CUSTOMER', 'SUPPLIER'], list: { value: LIST, problem: null }, rows: ROWS, asked: false, today: TODAY, prefix: '/w/SCA', busy: false, problem: null }

function FirstDayDesign({ model: { model } }: { readonly model: { readonly model: Partial<FirstDayModel> } }) {
  return inShell(FIRST_DAY_PATH[model.side ?? MODEL.side], createElement(FirstDayView, { model: { ...MODEL, ...model } }))
}

export const designScreen = defineDesignScreen<{ model: Partial<FirstDayModel> }>({
  screen: 'SCR-153D',
  title: 'What was open on the first day: the old program’s invoices, typed or pasted, each side by itself',
  view: FirstDayDesign,
  cases: [
    { id: 'typed', label: 'Two lines typed or pasted, one of them of a new customer', model: { model: {} } },
    { id: 'begin', label: 'Nothing yet: customers', model: { model: { rows: withRoom([]), list: { value: { ...LIST, items: [] }, problem: null } } } },
    { id: 'suppliers', label: 'The suppliers’ side', model: { model: { side: 'SUPPLIER' } } },
    { id: 'wrong', label: 'Pressed: each line says what it needs', model: { model: { asked: true, rows: withRoom([typed({ who: 'Demo Racing', number: '7', day: '31/2/2026', amount: '10' }), typed({ who: '', number: '8', day: '1/9/2026', amount: '10' }), typed({ who: 'Demo Riders GmbH', number: '9', day: '1/9/2026', amount: 'tanto' }), typed({ who: 'Demo Pelli', number: '10', day: '1/9/2026', amount: '10', said: 'OTHER_ROLE' })]) } } },
    { id: 'new-not-you', label: 'A person who may add nobody new', model: { model: { list: { value: { ...LIST, may: { write: true, newOnes: false } }, problem: null } } } },
    { id: 'read-only', label: 'A person who only looks, without amounts', model: { model: { list: { value: { currency: 'EUR', items: LIST.items.map(({ amount, openAmount, ...row }) => ({ ...row, mayGoOut: false })), known: [], may: { write: false, newOnes: false } }, problem: null } } } },
    { id: 'lost', label: 'The answer was lost', model: { model: { problem: 'problem.lost' } } },
    { id: 'reading', label: 'The list is read', model: { model: { list: { value: null, problem: null } } } },
    { id: 'no-right', label: 'A person who may see neither side', model: { model: { sides: [] } } },
  ],
})
