import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { DeskRead } from './api'
import { DesignDeskView, type DesignDeskModel } from './view/DesignDeskView'

/** The Design desk with a full day on it (made up): long names of files and brands, a design in its place, an answer to the floor being written. */

const ALPHA = { code: 'DEMO-A', name: 'Brand Alpha' }
const BETA = { code: 'DEMO-B', name: 'Brand Beta' }
const MB = 1_000_000

const DAY: DeskRead = {
  asked: [
    {
      kind: 'ORDER',
      id: 'o-1',
      number: 'SO-2026-0142',
      subject: 'Team jackets for the winter tour',
      party: ALPHA,
      why: 'GIVEN',
      since: '2026-11-17T08:10:00.000Z',
      picture: null,
      pieces: 46,
      toOffice: true,
      givenBy: 'Alex Demo',
      passed: { by: 'Alex Demo', at: '2026-11-17T08:12:00.000Z', words: 'Made-up: the logo on the left sleeve, two centimetres higher than on the last jacket, and the name on the back in white.' },
      files: [
        { id: 'f-1', name: 'sleeve-logo.pdf', contentType: 'application/pdf', sizeBytes: 2 * MB },
        { id: 'f-2', name: 'back-name-white.png', contentType: 'image/png', sizeBytes: 4 * MB },
      ],
      fileCount: 5,
    },
    {
      kind: 'ORDER',
      id: 'o-2',
      number: 'SO-2026-0139',
      subject: null,
      party: BETA,
      why: 'ON_IT',
      since: '2026-11-16T14:00:00.000Z',
      picture: null,
      pieces: 12,
      toOffice: true,
      sentBack: { by: 'Bea Esempio', at: '2026-11-17T07:40:00.000Z', words: 'Made-up: the red is the one of last year.' },
      files: [],
      fileCount: 0,
    },
    { kind: 'REQUEST', id: 'r-1', number: null, subject: 'Gloves', party: BETA, why: 'HELP_ASKED', since: '2026-11-15T10:00:00.000Z', picture: null, toOffice: true, files: [], fileCount: 0 },
  ],
  approvals: [
    { approvalId: 'a-1', orderId: 'o-3', number: 'SO-2026-0131', subject: 'Race suit, second colour', kind: 'ARTWORK', sentAt: '2026-11-14T09:00:00.000Z', state: 'OPEN', party: ALPHA },
    { approvalId: 'a-2', orderId: 'o-4', number: 'SO-2026-0128', subject: null, kind: 'PROOF', sentAt: '2026-11-13T09:00:00.000Z', state: 'OPEN', party: BETA },
  ],
  done: [{ record: 'ORDER', approvalId: 'a-3', orderId: 'o-5', number: 'SO-2026-0120', subject: 'Knee sliders', party: ALPHA, at: '2026-11-16T09:00:00.000Z', code: { placed: 1, pages: 3 } }],
  codes: [
    { orderId: 'o-6', number: 'SO-2026-0117', subject: 'Touring trousers', placed: 0, pages: 2 },
    { orderId: 'o-7', number: 'SO-2026-0112', subject: null, placed: 2, pages: 2 },
  ],
  floor: [
    { callId: 'c-1', orderId: 'o-1', companyId: 'co-1', workOrderId: 'wo-1', basketId: 'b-1', orderNumber: 'SO-2026-0142', basketCode: 'B-0405', what: 'ASK_LOGO', since: '2026-11-17T08:00:00.000Z', state: 'ASKED', label: 'Team jackets for the winter tour', picture: null, department: null, may: { askCustomer: true, giveAnswer: false } },
    { callId: 'c-2', orderId: 'o-5', companyId: null, workOrderId: null, basketId: null, orderNumber: 'SO-2026-0120', basketCode: 'B-0398', what: 'ASK_UNCLEAR', since: '2026-11-17T07:30:00.000Z', state: 'TAKEN', label: 'Knee sliders', picture: null, department: null, may: { askCustomer: true, giveAnswer: false } },
    { callId: 'c-3', orderId: 'o-3', companyId: null, workOrderId: null, basketId: null, orderNumber: 'SO-2026-0131', basketCode: 'B-0391', what: 'ASK_PATCH', since: '2026-11-16T15:00:00.000Z', state: 'WITH_CUSTOMER', label: null, picture: null, department: null, may: { askCustomer: false, giveAnswer: true } },
  ],
}

const design = (name: string, type: string): File => new File([new Uint8Array(2_400_000)], name, { type })

const desk = (over: Partial<DesignDeskModel> = {}): DesignDeskModel => ({
  prefix: '/w/DEMO',
  companyId: null,
  read: { status: 'ready', value: DAY },
  pictures: null,
  mayPlace: true,
  mayAnswer: true,
  mayPrint: true,
  maySend: true,
  answer: null,
  taking: null,
  problem: null,
  place: null,
  ...over,
})

export const designScreen = defineDesignScreen<DesignDeskModel>({
  screen: 'SCR-design-desk',
  title: 'Design desk',
  view: DesignDeskView,
  cases: [
    { id: 'day', label: 'A full day', model: desk() },
    {
      id: 'design-in-place',
      label: 'A design in its place, one on its way, one that did not go',
      model: desk({
        drafts: {
          'ORDER:o-1': { file: design('team-jackets-front.pdf', 'application/pdf'), words: 'Made-up: front and sleeve.', busy: false, problem: null },
          'ORDER:o-2': { file: design('jacket-red.pdf', 'application/pdf'), words: '', busy: true, problem: null },
          'REQUEST:r-1': { file: design('gloves.pdf', 'application/pdf'), words: '', busy: false, problem: 'Made-up: it did not go. Try again.' },
        },
      }),
    },
    { id: 'answer', label: 'An answer to the floor, with a file', model: desk({ answer: { callId: 'c-1', words: 'Made-up: the logo as on the picture.', file: design('sleeve-logo-place.pdf', 'application/pdf'), busy: false, failed: null } }) },
    { id: 'empty', label: 'Nothing to do', model: desk({ read: { status: 'ready', value: { asked: [], approvals: [], codes: [], floor: [], done: [] } } }) },
    { id: 'loading', label: 'Being read', model: desk({ read: { status: 'loading' } }) },
    { id: 'failed', label: 'Not read', model: desk({ read: { status: 'failed', problem: 'Made-up: the network is away.' } }) },
  ],
})
