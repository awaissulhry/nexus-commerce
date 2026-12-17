import { createElement } from 'react'
import { defineDesignScreen } from '../design/design-screen'
import { WithMessages } from '../../record-panels/i18n'
import { describedLine, kindsRecord, mtmLine, TODAY } from '../../portal/customer/neworder/design-data'
import { shownGridOf } from '../lines-grid/draft/model'
import { draftViewOf, headerDraftOf } from './model'
import type { DraftRecord } from './schema'
import { DRAFT_NS } from './words'
import { DraftPage, type DraftPageModel } from './view/DraftPage'

/**
 * SCR-185-od › the office's draft order without the host's frame (THE SIMPLE ORDER START, od-tw t.3; Session 2 PR 2, design 2): the mail
 * part on top and THE lines grid under it, with a row in each state ("Not decided yet" an answer), before the first save (the start) and
 * changed elsewhere. No price anywhere (the view is price-free). The portal's is a window (DraftWindow). Made-up data.
 */

const suit = mtmLine({ seq: 2, description: 'Custom race suit for the team', colourText: 'Black and white, as the sketch', choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }, { topic: 'Protection class', options: ['AA', 'AAA'], picked: 'AAA' }] })
const gloves = describedLine({ seq: 3, description: 'Team gloves', colourText: null, quantity: null, pieces: 0 })

function recordOf(): DraftRecord {
  return kindsRecord({
    custom: [suit, gloves],
    request: {
      subject: 'Race team kit for 2027',
      designStarted: true,
      savedBy: { who: 'FACTORY', name: null },
      stillOpen: {
        openCount: 4,
        confirmHeld: true,
        items: [
          { kind: 'CHOICE', lineId: suit.id, seq: suit.seq, topic: 'Leather', state: 'NOT_DECIDED', confirmNeeds: false },
          { kind: 'SIZING', lineId: gloves.id, seq: gloves.seq, topic: null, state: 'NOT_DECIDED', confirmNeeds: false },
          { kind: 'COLOUR', lineId: gloves.id, seq: gloves.seq, topic: null, state: 'NOT_DECIDED', confirmNeeds: true },
          { kind: 'PIECES', lineId: gloves.id, seq: gloves.seq, topic: null, state: 'NOT_DECIDED', confirmNeeds: true },
        ],
      },
    },
  })
}

function caseOf(over: Partial<DraftPageModel> = {}): DraftPageModel {
  const record = over.draft === null ? null : recordOf()
  return {
    draft: record ? draftViewOf(record) : null,
    today: TODAY,
    header: headerDraftOf(record?.request ?? null),
    headerErrors: {},
    save: { kind: 'idle' },
    writeHeld: null,
    problem: null,
    stale: false,
    notice: null,
    offlineSince: null,
    styles: [{ id: '0194f0e2-1940-7000-8000-000000000001', code: 'JKT-100', name: 'Giacca Corsa Esempio', ownLabel: false }],
    uploads: [],
    keys: [],
    ...over,
  }
}

function DraftPageCase({ model }: { model: DraftPageModel }) {
  return createElement(WithMessages, { namespaces: [DRAFT_NS, 'ds-words'] }, createElement(DraftPage, { model, grid: shownGridOf(model.draft?.request ?? null) }))
}

export const designScreen = defineDesignScreen<DraftPageModel>({
  screen: 'SCR-185-od',
  title: 'The draft order — the office’s page without its frame',
  view: DraftPageCase,
  cases: [
    { id: 'draft', label: 'A draft: the customer, the fields and the lines', model: caseOf() },
    { id: 'start', label: 'Before the first save: the message and the attachments stand on top too', model: caseOf({ draft: null, letter: true }) },
    { id: 'stale', label: 'Changed elsewhere: who, and Read again', model: caseOf({ stale: true, staleBy: { who: 'COLLEAGUE', name: 'Bea Esempio' } }) },
  ],
})
