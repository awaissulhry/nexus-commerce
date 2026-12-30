import { describe, expect, it } from 'vitest'
import { releaseWaits } from './basket'
import { papersInItalian, withItalian } from './checks-it'
import {
  fourEyesInForce,
  inspectionHold,
  isFourEyesLoosening,
  judgedAgain,
  lotHolds,
  openChecks,
  releasable,
  RELEASE_OVER_CELL,
  RELEASE_WITHOUT_PASSED,
  releaseChecks,
  releaseRefusalIssues,
  releaseStops,
  releaseSummary,
  reversalImpact,
  reversalProblems,
  secondPersonReasons,
  type DecidedCheck,
  type ReleaseFacts,
} from './rules'

/** The release gate, four eyes as a setting, the reversal and goods on hold (B-W1-45; Q1 (a), Q3 (a)), figures by hand. */

const facts = (over: Partial<ReleaseFacts> = {}): ReleaseFacts => ({
  workOrder: { number: 'WO-0007', status: 'IN_PROGRESS' },
  inspection: { label: 'WO-0007 · inspection 1', status: 'PASSED', lotSize: 6, releasedFrom: 2 },
  cell: { label: 'BLK 52', pieces: 8, netReleased: 2 },
  quantity: 3,
  tracking: 'BATCH',
  serials: { named: 0, problems: [], available: 0 },
  labels: { printed: 6 },
  certificate: { allowed: true, words: 'Covered: CERT-01 (EN 17092-3, AA) covers BLK 52 today.' },
  documents: [],
  lotsOnHold: [],
  maker: { made: false, words: 'You made none of these garments.' },
  secondPerson: { reasons: [], releaserIsInspector: true },
  ...over,
})
const open = (input: ReleaseFacts) => openChecks(releaseChecks(input)).map((check) => check.code)

describe('the release gate', () => {
  it('a change that waits for its answer at the certificate: the label and the certificate say it before anybody presses, once; a label that is printed already stands', () => {
    const waits = { en: 'Version 2 changes it, and nobody checked it yet.', it: 'La versione 2 lo cambia, e nessuno l’ha controllata.' }
    const held = facts({ labels: { printed: 2 }, certificate: { allowed: true, words: 'Covered.', waits } })
    const checks = withItalian(releaseChecks(held), held)
    for (const code of ['LABELS', 'CERTIFICATE']) expect(checks.find((check) => check.code === code), code).toMatchObject({ state: 'OPEN', message: waits.en, messageIt: waits.it, fix: expect.stringContaining('Compliance answers it') })
    // One thing to wait for: the refusal and the count say it once, and the check page asks for the label, never for a certificate that is there.
    expect([releaseSummary(checks), releaseRefusalIssues(checks).map((issue) => issue.path)]).toEqual(['Release · 1 check open', ['checks/LABELS', 'checks/LABELS/fix']])
    expect(releaseWaits(checks).map((wait) => wait.code)).toEqual([])
    expect(open(facts({ certificate: { allowed: true, words: 'Covered.', waits } }))).toEqual([])
    // The answer was no: nobody is asked any more, a certificate for this version is needed.
    const no = releaseChecks(facts({ labels: { printed: 2 }, certificate: { allowed: true, words: 'Covered.', waits: { ...waits, refused: true } } }))
    for (const code of ['LABELS', 'CERTIFICATE']) expect(no.find((check) => check.code === code)?.fix, code).toMatch(/adds a certificate that covers this version/)
    // A garment with its own number gets it with its label: none is ready, and the window says why before one is picked. One that is ready, or nothing left to release: as before.
    const numbered = (over: Partial<ReleaseFacts>) => releaseChecks(facts({ tracking: 'SERIAL', quantity: null, labels: { printed: 0 }, serials: { named: 0, problems: [], available: 0 }, certificate: { allowed: true, words: 'Covered.', waits }, ...over }))
    const says = (checks: ReturnType<typeof releaseChecks>) => ['SERIALS', 'LABELS', 'CERTIFICATE'].map((code) => { const check = checks.find((entry) => entry.code === code)!; return [check.state, check.message === waits.en, check.fix?.includes('Compliance') ?? false] })
    expect(says(numbered({}))).toEqual([['OPEN', false, true], ['OPEN', true, true], ['OPEN', true, true]])
    expect(says(numbered({ serials: { named: 0, problems: [], available: 1 } })).map(([state]) => state)).toEqual(['OK', 'OK', 'OK'])
    expect(says(numbered({ cell: { label: 'BLK 52', pieces: 8, netReleased: 8 } })).slice(1).map(([state]) => state)).toEqual(['OK', 'OK'])
    // A certificate that covers nothing is said as that.
    expect(releaseChecks(facts({ labels: { printed: 2 }, certificate: { allowed: false, words: 'No certificate.', waits: null } })).filter((check) => check.state === 'OPEN').map((check) => check.message)).toContain('No certificate.')
  })

  it('passes when every check holds: the inspector who made none of the garments releases alone', () => {
    const checks = releaseChecks(facts())
    expect(open(facts())).toEqual([])
    expect(releaseSummary(checks)).toBe('Ready to release')
    expect(checks.find((check) => check.code === 'SECOND_PERSON')!.state).toBe('NOT_NEEDED')
    // 8 pieces, 2 released: 6 left in the cell; the lot of 6 released 2: 4 left.
    expect(releasable(facts())).toBe(4)
  })

  it('names every open check at once, with its fix (PLT-097)', () => {
    const refused = facts({
      workOrder: { number: 'WO-0007', status: 'DRAFT' },
      quantity: 5,
      labels: { printed: 3 },
      certificate: { allowed: false, words: 'Size 58 is not covered: certificate CERT-01 covers 46-56.' },
      documents: [{ code: 'DECLARATION_OF_CONFORMITY', message: 'No signed Declaration of Conformity is on file for version 2.' }],
      lotsOnHold: [{ code: 'L-0231', qualityStatus: 'BLOCKED', crViStatus: 'FAIL' }],
      maker: { made: true, words: 'You made 4 of these garments (scans of the work order).' },
    })
    expect(open(refused)).toEqual(['WORK_ORDER', 'QUANTITY', 'LABELS', 'CERTIFICATE', 'DOCUMENTS', 'LOTS', 'MAKER'])
    const byCode = new Map(releaseChecks(refused).map((check) => [check.code, check]))
    expect(byCode.get('QUANTITY')!.message).toBe('The inspection judged a lot of 6; 4 garment(s) of it are left to release (a reversed garment is released again only from a new inspection). 5 asked.')
    // 3 printed, 2 released, 5 asked: 7 needed, 4 more labels.
    expect(byCode.get('LABELS')!.message).toBe('BLK 52 has 3 garment label(s) printed and 2 garment(s) released: 5 can be released until 4 more label(s) are printed.')
    expect(byCode.get('LOTS')!.message).toBe('Material lot(s) on hold: L-0231 failed chromium VI. Garments made from them are not released.')
    expect(releaseSummary(releaseChecks(refused))).toBe('Release · 7 checks open')
    expect(releaseRefusalIssues(releaseChecks(refused)).slice(0, 2)).toMatchObject([
      { path: 'checks/WORK_ORDER', message: 'Work order WO-0007 is draft: its garments are released while it is released, in progress or completed.' },
      { path: 'checks/WORK_ORDER/fix', message: 'Release the work order first, or reopen the work.' },
    ])
  })

  it('caps by the cell and by the lot; only a PASSED inspection releases', () => {
    // The cell: 8 pieces, 7 released → 1 left.
    expect(releasable(facts({ cell: { label: 'BLK 52', pieces: 8, netReleased: 7 } }))).toBe(1)
    expect(releaseChecks(facts({ cell: { label: 'BLK 52', pieces: 8, netReleased: 7 }, labels: { printed: 9 } })).find((check) => check.code === 'QUANTITY')!.message).toBe(
      'BLK 52 has 1 garment(s) left to release (its pieces less what is released, less reversals). 3 asked: 2 above the planned pieces (overproduction).',
    )
    // owr-ov-d (BLOCKS D9): the garments asked are judged against the rooms whatever the inspection's state; the INSPECTION check says it.
    expect(open(facts({ inspection: { label: 'WO-0007 · inspection 1', status: 'FAILED', lotSize: 6, releasedFrom: 0 } }))).toEqual(['INSPECTION'])
    expect(releasable(facts({ inspection: { label: 'WO-0007 · inspection 1', status: 'FAILED', lotSize: 6, releasedFrom: 0 } }))).toBe(0)
    expect(releasable(facts({ inspection: null }))).toBe(0)
    expect(open(facts({ inspection: null }))).toEqual(['INSPECTION', 'QUANTITY'])
  })

  it('a lot that names its baskets releases what it looked at of this colour and size, and nothing of another', () => {
    const lot = (looked: { garments: number; released: number } | undefined) => facts({ inspection: { label: 'INS-9', status: 'PASSED', lotSize: 6, releasedFrom: 0, looked } })
    expect([lot(undefined), lot({ garments: 6, released: 0 }), lot({ garments: 2, released: 1 }), lot({ garments: 0, released: 0 })].map(releasable)).toEqual([6, 6, 1, 0])
    expect(open(lot({ garments: 2, released: 1 }))).toEqual(['QUANTITY'])
    expect(releaseChecks(lot({ garments: 2, released: 1 })).find((check) => check.code === 'QUANTITY')!.message).toBe('This inspection looked at 2 garment(s) of BLK 52; 1 of them are left to release. 3 asked.')
    // Nobody passes that as overproduction.
    expect(releaseStops(releaseChecks(lot({ garments: 0, released: 0 })), { papers: true, labelsOutside: true, unpassed: true, overCell: true }).stops.map((check) => check.code)).toEqual(['QUANTITY'])
  })

  it('a garment is released once: the old release of a basket that was looked at again is taken back first, and the words name it', () => {
    // Five were looked at, in two inspections one after the other; the five of the first one are released.
    const again = (netReleased: number, release: string | null = 'REL-7') =>
      facts({ quantity: null, cell: { label: 'BLK 52', pieces: 10, netReleased, looked: { garments: 5, release } }, inspection: { label: 'INS-9', status: 'PASSED', lotSize: 5, releasedFrom: 0, looked: { garments: 5, released: 0 } }, labels: { printed: 10 } })
    expect([releasable(again(5)), releasable(again(2)), releasable(again(0, null))]).toEqual([0, 3, 5])
    const check = releaseChecks(again(5)).find((entry) => entry.code === 'QUANTITY')!
    expect(check.message).toBe('5 garment(s) of BLK 52 were looked at, and 5 are released already (REL-7): 0 more can go. A garment is released once.')
    expect(check.fix).toBe('Was a basket mended and looked at again? Take its old release REL-7 back first, then release it from this inspection.')
  })

  it('the old release that is named is the one of the basket that was mended, not the newest one; beside it nothing waits', () => {
    // Ten were looked at and five are released: of the basket that was mended since. Another basket waits for its first release.
    const cell = { label: 'BLK 52', pieces: 20, netReleased: 5, looked: { garments: 10, release: 'REL-9' } }
    const of = (before: { garments: number; release: string } | undefined, quantity: number | null = null) =>
      facts({ quantity, cell, inspection: { label: 'INS-9', status: 'PASSED', lotSize: 5, releasedFrom: 0, looked: { garments: 5, released: 0, before } }, labels: { printed: 20 } })
    expect([releasable(of({ garments: 5, release: 'REL-4' })), releasable(of({ garments: 2, release: 'REL-4' })), releasable(of(undefined))]).toEqual([0, 3, 5])
    const check = releaseChecks(of({ garments: 5, release: 'REL-4' }, 5)).find((entry) => entry.code === 'QUANTITY')!
    expect([check.state, check.fix]).toEqual(['OPEN', 'Was a basket mended and looked at again? Take its old release REL-4 back first, then release it from this inspection.'])
    expect(check.message).toBe('5 garment(s) of BLK 52 were looked at, and 5 are released already (REL-4): 0 more can go. A garment is released once. 5 asked.')
    expect(releaseChecks(of(undefined, 5)).find((entry) => entry.code === 'QUANTITY')!.state).toBe('OK')
  })

  it('an inspection that names no basket releases nothing, says so, and says the way out; an old one keeps its number', () => {
    const lot = (looked: { garments: number; released: number; nothing?: boolean } | undefined) => facts({ inspection: { label: 'INS-9', status: 'PASSED', lotSize: 6, releasedFrom: 0, looked } })
    const none = lot({ garments: 0, released: 0, nothing: true })
    expect([releasable(none), releasable(lot(undefined))]).toEqual([0, 6])
    expect(releaseChecks(none).find((check) => check.code === 'QUANTITY')).toMatchObject({ state: 'OPEN', message: expect.stringContaining('names no basket'), fix: 'Open a new final inspection and pick the baskets that you check.' })
  })

  it('a check of ONE basket that no longer speaks of it releases nothing, and nobody passes that with a reason', () => {
    const outdated = facts({ inspection: { label: 'INS-7', status: 'PASSED', lotSize: 6, releasedFrom: 0, outdated: 'B-0007' } })
    expect(releasable(outdated)).toBe(0)
    const check = releaseChecks(outdated).find((entry) => entry.code === 'INSPECTION')
    expect(check).toMatchObject({ state: 'OPEN', message: expect.stringContaining('no longer counts for basket B-0007') })
    expect(releaseStops([check!], { papers: true, labelsOutside: true, unpassed: true, overCell: true }).stops).toHaveLength(1)
  })

  it('a passed check whose inspector the records name as a maker since releases nothing: it says why, and who checks again', () => {
    const signed = (unsound: 'MADE' | 'SENTENCE' | 'PROTECTS', status: string) => facts({ inspection: { label: 'INS-8', status, lotSize: 6, releasedFrom: 0, unsound } })
    const check = releaseChecks(signed('MADE', 'PASSED')).find((entry) => entry.code === 'INSPECTION')!
    expect(check).toMatchObject({ state: 'OPEN', message: expect.stringMatching(/now name its inspector among those who made garments of work order WO-0007/), fix: expect.stringMatching(/^An inspector who made none of the garments checks them again/) })
    expect(releaseStops([check], { papers: true, labelsOutside: true, unpassed: true, overCell: true }).stops).toHaveLength(1)
    expect(releasable(signed('MADE', 'PASSED'))).toBe(0)
    // Signed by one person who was alone, on garments that turn out to protect.
    const protects = withItalian(releaseChecks(signed('PROTECTS', 'PASSED')), signed('PROTECTS', 'PASSED')).find((entry) => entry.code === 'INSPECTION')!
    expect(protects).toMatchObject({ state: 'OPEN', message: expect.stringMatching(/one person made and checked these garments, and they protect the rider/), messageIt: expect.stringMatching(/Li ricontrolla una seconda persona/), fix: 'A second person checks them again.' })
    expect(releasable(signed('PROTECTS', 'PASSED'))).toBe(0)
    // Nobody signed it yet: "sign it first" is the way out, and no reason passes over it.
    for (const why of ['MADE', 'SENTENCE'] as const) {
      const unsigned = releaseChecks(signed(why, 'OPEN')).find((entry) => entry.code === 'INSPECTION')!
      expect([unsigned.fix, unsigned.override]).toEqual(['Sign the inspection first.', undefined])
    }
  })

  it('owr-ov-d (BLOCKS D9, D11): an OPEN or FAILED inspection and overs above the cell are warnings for who may pass them; the lot cap and a CANCELLED inspection stay stops', () => {
    const inspection = (status: string) => ({ label: 'WO-0007 · inspection 1', status, lotSize: 6, releasedFrom: 0 })
    const all = { papers: false, labelsOutside: false, unpassed: true, overCell: true }
    for (const status of ['OPEN', 'FAILED']) {
      const checks = releaseChecks(facts({ inspection: inspection(status) }))
      expect(checks.find((check) => check.code === 'INSPECTION')!.override).toBe(RELEASE_WITHOUT_PASSED)
      expect(releaseStops(checks, all)).toEqual({ stops: [], warnings: [{ code: 'RELEASE_WITHOUT_PASSED_INSPECTION', words: `WO-0007 · inspection 1 is ${status}: only a PASSED inspection releases garments.`, overridable: true }] })
      expect(releaseStops(checks, { ...all, unpassed: false }).stops.map((check) => check.code)).toEqual(['INSPECTION'])
    }
    const cancelled = releaseChecks(facts({ inspection: inspection('CANCELLED') }))
    expect(releaseStops(cancelled, all).stops.map((check) => check.code)).toEqual(['INSPECTION'])
    expect(releaseStops(releaseChecks(facts({ inspection: null })), all).stops.map((check) => check.code)).toEqual(['INSPECTION', 'QUANTITY'])
    // Overs: 8 pieces, 7 released (1 left in the cell), the lot has 4 left: 3 asked → 2 overs, a warning.
    const overs = releaseChecks(facts({ cell: { label: 'BLK 52', pieces: 8, netReleased: 7 }, labels: { printed: 10 } }))
    expect(releaseStops(overs, all).warnings.map((warning) => warning.code)).toEqual([RELEASE_OVER_CELL])
    expect(releaseStops(overs, { ...all, overCell: false }).stops.map((check) => check.code)).toEqual(['QUANTITY'])
    // Above the lot's room (4 left): a stop even for who may pass overs.
    const lot = releaseChecks(facts({ cell: { label: 'BLK 52', pieces: 8, netReleased: 7 }, quantity: 5, labels: { printed: 12 } }))
    expect(lot.find((check) => check.code === 'QUANTITY')!.override).toBeUndefined()
    expect(releaseStops(lot, all).stops.map((check) => check.code)).toEqual(['QUANTITY'])
    // A release from an inspection that did not pass always needs a second person.
    expect(secondPersonReasons({ overridden: false, rule: 'WHEN_REQUIRED', customerListed: false, conditions: [], unpassed: true })).toEqual(['OVERRIDE'])
  })

  it('a serial-tracked cell names exactly its serials, each with its label', () => {
    const serial = facts({ tracking: 'SERIAL', quantity: 2, serials: { named: 1, problems: [], available: 3 }, labels: { printed: 1 } })
    expect(releaseChecks(serial).find((check) => check.code === 'SERIALS')!.message).toBe('Name exactly 2 serial(s) of BLK 52: 1 named.')
    expect(open(facts({ tracking: 'SERIAL', quantity: 2, serials: { named: 2, problems: [], available: 3 }, labels: { printed: 2 } }))).toEqual([])
    expect(open(facts({ tracking: 'SERIAL', quantity: 2, serials: { named: 2, problems: ['SN-X is VOID.'], available: 3 }, labels: { printed: 2 } }))).toEqual(['SERIALS'])
    expect(open(facts({ tracking: 'SERIAL', quantity: 2, serials: { named: 2, problems: [], available: 3 }, labels: { printed: 1 } }))).toEqual(['LABELS'])
  })

  it('owr-ov-d1/d2 (BLOCKS D15, D13): the papers and a batch style\'s labels applied outside Nexus are warnings; every other check a stop', () => {
    const labels = releaseChecks(facts({ labels: { printed: 3 } }))
    expect(open(facts({ labels: { printed: 3 } }))).toEqual(['LABELS'])
    expect(releaseStops(labels, { papers: false, labelsOutside: true })).toEqual({ stops: [], warnings: [{ code: 'GARMENT_LABELS_OUTSIDE', words: expect.stringContaining('more label(s) are printed'), overridable: true }] })
    // A serial's label stays a stop (traceability): the API passes labelsOutside only for a batch style.
    expect(releaseStops(labels, { papers: true, labelsOutside: false }).stops.map((check) => check.code)).toEqual(['LABELS'])
    const papers = releaseChecks(facts({ documents: [{ code: 'DECLARATION_OF_CONFORMITY', message: 'No signed DoC (made-up).' }] }))
    expect(releaseStops(papers, { papers: true, labelsOutside: true }).warnings.map((warning) => warning.code)).toEqual(['PPE_PAPERS_NOT_ON_FILE'])
    expect(releaseStops(papers, { papers: false, labelsOutside: true }).stops.map((check) => check.code)).toEqual(['DOCUMENTS'])
  })
})

describe('four eyes as a setting (Owner answer Q1 (a))', () => {
  it('a person who is alone passes their own work and their own signature, never what a customer was promised', () => {
    const own = { maker: { made: true, words: 'You made some.' }, alone: true }
    const stateOf = (checks: ReturnType<typeof releaseChecks>, code: string) => checks.find((check) => check.code === code)!.state
    const alone = releaseChecks(facts({ ...own, secondPerson: { reasons: ['OVERRIDE', 'ALWAYS'], releaserIsInspector: true } }))
    expect([stateOf(alone, 'MAKER'), stateOf(alone, 'SECOND_PERSON')]).toEqual(['OK', 'OK'])
    const promised = releaseChecks(facts({ ...own, secondPerson: { reasons: ['CUSTOMER'], releaserIsInspector: true } }))
    expect([stateOf(promised, 'MAKER'), stateOf(promised, 'SECOND_PERSON')]).toEqual(['OK', 'OPEN'])
    const not = releaseChecks(facts({ ...own, alone: false, secondPerson: { reasons: ['ALWAYS'], releaserIsInspector: true } }))
    expect([stateOf(not, 'MAKER'), stateOf(not, 'SECOND_PERSON')]).toEqual(['OPEN', 'OPEN'])
  })

  it('needs a second person for an override, a listed customer or the ALWAYS rule; the inspector then does not release alone', () => {
    expect(secondPersonReasons({ overridden: false, rule: 'WHEN_REQUIRED', customerListed: false })).toEqual([])
    expect(secondPersonReasons({ overridden: true, rule: 'ALWAYS', customerListed: true })).toEqual(['OVERRIDE', 'CUSTOMER', 'ALWAYS'])
    const needs = facts({ secondPerson: { reasons: ['CUSTOMER'], releaserIsInspector: true } })
    expect(open(needs)).toEqual(['SECOND_PERSON'])
    expect(releaseChecks(needs).find((check) => check.code === 'SECOND_PERSON')!.message).toBe("You signed the result; a second person must release it: the customer's garments always need a second person.")
    expect(open(facts({ secondPerson: { reasons: ['OVERRIDE'], releaserIsInspector: false } }))).toEqual([])
  })

  it('the company rule wins, the lists of both apply; loosening is ALWAYS → WHEN_REQUIRED or a customer taken off', () => {
    expect(fourEyesInForce(null, null)).toEqual({ rule: 'WHEN_REQUIRED', source: 'DEFAULT', partyIds: [], conditions: ['CUSTOMER', 'OVERRIDE'] })
    expect(fourEyesInForce({ releaseFourEyes: null, secondPersonPartyIds: ['p2'] }, { releaseFourEyes: 'ALWAYS', secondPersonPartyIds: ['p1', 'p2'] })).toEqual({ rule: 'ALWAYS', source: 'TENANT', partyIds: ['p1', 'p2'], conditions: ['CUSTOMER', 'OVERRIDE'] })
    // B-W2b-118: the conditions as the trigger reads them (a row's list, the company's and the tenant's together).
    expect(fourEyesInForce({ releaseFourEyes: null, secondPersonPartyIds: [], fourEyesConditions: [] }, { releaseFourEyes: null, secondPersonPartyIds: [], fourEyesConditions: ['CUSTOMER'] }).conditions).toEqual(['CUSTOMER'])
    expect(fourEyesInForce({ releaseFourEyes: 'WHEN_REQUIRED', secondPersonPartyIds: [] }, { releaseFourEyes: 'ALWAYS', secondPersonPartyIds: [] }).source).toBe('COMPANY')
    expect(isFourEyesLoosening({ releaseFourEyes: 'ALWAYS', secondPersonPartyIds: [] }, { releaseFourEyes: null, secondPersonPartyIds: [] })).toBe(true)
    expect(isFourEyesLoosening({ releaseFourEyes: null, secondPersonPartyIds: ['p1'] }, { releaseFourEyes: 'ALWAYS', secondPersonPartyIds: [] })).toBe(true)
    expect(isFourEyesLoosening({ releaseFourEyes: null, secondPersonPartyIds: ['p1'] }, { releaseFourEyes: 'WHEN_REQUIRED', secondPersonPartyIds: ['p1', 'p2'] })).toBe(false)
  })
})

describe('the reversal', () => {
  it('takes back only what no shipment holds; serials go to rework or scrap', () => {
    // The release of 4 (1 reversed already); the cell has 5 released net, 1 packed on a DRAFT, 2 shipped.
    const impact = reversalImpact({ released: 4, reversed: 1, cell: { netReleased: 5, onDraft: 1, packed: 0, shipped: 2 } })
    expect(impact).toEqual({
      reversible: 2,
      onDraft: 1,
      packed: 0,
      shipped: 2,
      words: '2 in the house → put on hold · 1 on a shipment not yet gone → remove the line (or cancel the shipment) first · 2 shipped → cannot be pulled back here: the PPE register entry follows them.',
    })
    expect(reversalProblems({ quantity: 2, impact, tracking: 'BATCH', serialIds: [], serialsTo: null })).toEqual([])
    expect(reversalProblems({ quantity: 3, impact, tracking: 'BATCH', serialIds: ['s1'], serialsTo: 'MADE' }).map((entry) => entry.path)).toEqual(['quantity', 'serialIds', 'serialsTo'])
    expect(reversalProblems({ quantity: 2, impact, tracking: 'SERIAL', serialIds: ['s1', 's1'], serialsTo: undefined }).map((entry) => entry.path)).toEqual(['serialIds', 'serialsTo'])
    expect(reversalProblems({ quantity: 2, impact, tracking: 'SERIAL', serialIds: ['s1', 's2'], serialsTo: 'VOID' })).toEqual([])
  })
})

describe('goods on hold (Owner answer Q3 (a))', () => {
  it('an inspection that FAILED, or whose released garments were taken back, holds them until THEY are judged again', () => {
    expect(inspectionHold({ status: 'FAILED', reversed: 0, judgedAgain: false }).onHold).toBe(true)
    expect(inspectionHold({ status: 'FAILED', reversed: 0, judgedAgain: true }).onHold).toBe(false)
    expect(inspectionHold({ status: 'PASSED', reversed: 2, judgedAgain: false })).toEqual({ onHold: true, words: '2 released garment(s) were taken back: on hold until a new inspection passes.' })
    expect(inspectionHold({ status: 'PASSED', reversed: 0, judgedAgain: false }).onHold).toBe(false)
  })

  it('a material lot not released holds the garments made from it', () => {
    expect(lotHolds({ qualityStatus: 'RELEASED', crViStatus: 'PASS' })).toBe(false)
    expect(lotHolds({ qualityStatus: 'QUARANTINE', crViStatus: 'PENDING' })).toBe(true)
    expect(lotHolds({ qualityStatus: 'RELEASED', crViStatus: 'FAIL' })).toBe(true)
  })

  it('a check of the whole order lifts every hold; a check of one basket only its own', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 10, n, 10))
    const check = (id: string, n: number, more: Partial<DecidedCheck> = {}): DecidedCheck => ({ id, status: 'PASSED', decidedAt: day(n), bundleId: null, lotSize: 4, ...more })
    const basket = { since: day(2), bundleId: 'b1', garments: 1 }
    expect(judgedAgain(basket, [check('i1', 1)])).toBe(false)
    expect(judgedAgain(basket, [check('i1', 3)])).toBe(true)
    expect(judgedAgain(basket, [check('i1', 3, { bundleId: 'b2', lotSize: 1 })])).toBe(false)
    expect(judgedAgain(basket, [check('i1', 3, { bundleId: 'b1', lotSize: 1 })])).toBe(true)
    // It failed again: the older hold is over (the new one says how it stands), but nothing passed.
    const failed = [check('i1', 3, { bundleId: 'b1', status: 'FAILED' })]
    expect([judgedAgain(basket, failed), judgedAgain(basket, failed, false)]).toEqual([false, true])
    // Garments of a lot name no basket: as many garments of the same cell, basket by basket (each once).
    const lot = { since: day(2), bundleId: null, workOrderSizeId: 'c1', garments: 2 }
    const one = check('i1', 3, { bundleId: 'b1', workOrderSizeId: 'c1', lotSize: 1 })
    expect(judgedAgain(lot, [one])).toBe(false)
    expect(judgedAgain(lot, [one, check('i2', 4, { bundleId: 'b1', workOrderSizeId: 'c1', lotSize: 1 })])).toBe(false)
    expect(judgedAgain(lot, [one, check('i2', 4, { bundleId: 'b9', workOrderSizeId: 'c2', lotSize: 1 })])).toBe(false)
    expect(judgedAgain(lot, [one, check('i2', 4, { bundleId: 'b2', workOrderSizeId: 'c1', lotSize: 1 })])).toBe(true)
  })

  it('a check of a lot that names its baskets lifts the hold of those, never of another one', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 10, n, 10))
    const lot = (n: number, ...ids: string[]): DecidedCheck => ({ id: `i${n}`, status: 'PASSED', decidedAt: day(n), bundleId: null, lotSize: 4 * ids.length, baskets: ids.map((bundleId) => ({ bundleId, workOrderSizeId: 'c1', garments: 4 })) })
    const basket = { since: day(2), bundleId: 'b1', garments: 4 }
    expect([judgedAgain(basket, [lot(3, 'b2')]), judgedAgain(basket, [lot(3, 'b2', 'b1')])]).toEqual([false, true])
    // The failed lot of b1 and b2: both are looked at again, in one inspection or in two; b3 is as many garments, and answers for none of them.
    const failed = { since: day(2), bundleId: null, garments: 8, baskets: ['b1', 'b2'] }
    expect([[lot(3, 'b3', 'b4')], [lot(3, 'b1')], [lot(3, 'b1'), lot(4, 'b2')], [lot(3, 'b1', 'b2')]].map((checks) => judgedAgain(failed, checks))).toEqual([false, false, true, true])
  })

  it('the release of one basket is taken back whole, or what no shipment holds of it', () => {
    const impact = reversalImpact({ released: 5, reversed: 0, cell: { netReleased: 5, onDraft: 0, packed: 0, shipped: 0 } })
    const asked = (quantity: number, basket: boolean) => reversalProblems({ basket, quantity, impact, tracking: 'BATCH', serialIds: [], serialsTo: null })
    expect(asked(1, false)).toEqual([])
    expect(asked(1, true)).toMatchObject([{ path: 'quantity', message: expect.stringContaining('taken back whole: 5') }])
    expect(asked(5, true)).toEqual([])
    const rest = reversalImpact({ released: 5, reversed: 0, cell: { netReleased: 5, onDraft: 0, packed: 0, shipped: 2 } })
    expect(reversalProblems({ basket: true, quantity: 3, impact: rest, tracking: 'BATCH', serialIds: [], serialsTo: null })).toEqual([])
  })
})

describe('the open checks in Italian, for the bench', () => {
  const said = (input: ReleaseFacts) => Object.fromEntries(withItalian(releaseChecks(input), input).flatMap((check) => (check.state === 'OPEN' ? [[check.code, check.messageIt]] : [])))

  it('every open check has a sentence of its own, with the numbers that matter; a check that is well has one too', () => {
    const documents = [{ code: 'DECLARATION_OF_CONFORMITY', message: 'x', languages: ['it', 'en'] }, { code: 'USER_INFORMATION', message: 'x' }]
    const input = facts({
      workOrder: { number: 'WO-0007', status: 'DRAFT' },
      quantity: 5,
      labels: { printed: 3 },
      certificate: { allowed: false, words: 'Size 58 is not covered.' },
      documents,
      lotsOnHold: [{ code: 'L-1', qualityStatus: 'QUARANTINE', crViStatus: 'PASS' }],
      maker: { made: true, words: 'You made some.' },
      secondPerson: { reasons: ['ALWAYS'], releaserIsInspector: true },
    } as Partial<ReleaseFacts>)
    expect(said(input)).toEqual({
      WORK_ORDER: 'L’ordine di lavoro WO-0007 non è in lavorazione: ora non si rilascia nessun capo.',
      QUANTITY: 'Il collaudo vale per un lotto di 6. Ne restano da rilasciare: 4. Richiesti: 5.',
      LABELS: 'BLK 52: manca l’etichetta di 4 capi.',
      CERTIFICATE: 'Nessun certificato valido copre BLK 52 oggi.',
      DOCUMENTS: 'Un DPI parte solo con le sue carte. Manca: la dichiarazione di conformità UE firmata (it, en); la nota informativa.',
      LOTS: 'Materiale fermo: L-1 in quarantena.',
      MAKER: 'Hai lavorato su questo ordine: lo rilascia un altro ispettore.',
      SECOND_PERSON: 'Il risultato l’hai firmato tu: lo rilascia una seconda persona.',
    })
    // The words of the certificate and of the maker come with the facts: the others are the check's own.
    expect(withItalian(releaseChecks(facts()), facts()).filter((check) => check.messageIt === undefined).map((check) => check.code)).toEqual(['CERTIFICATE', 'MAKER'])
    expect(papersInItalian(documents)).toBe(said(input).DOCUMENTS)
  })

  it('an inspection says why it releases nothing: not signed, not passed, or signed for a basket that went back', () => {
    const of = (over: Partial<NonNullable<ReleaseFacts['inspection']>>) => said(facts({ inspection: { label: 'WO-0007 · 1', status: 'PASSED', lotSize: 6, releasedFrom: 0, ...over } as ReleaseFacts['inspection'] })).INSPECTION
    expect([of({ status: 'OPEN' }), of({ status: 'FAILED' }), of({ outdated: 'B-7' })]).toEqual([
      'WO-0007 · 1 non è ancora firmato.',
      'WO-0007 · 1 non è superato: questi capi non si rilasciano.',
      'WO-0007 · 1 non vale più per il cesto B-7: dopo la firma è tornato indietro, è stato ricontrollato, o il suo rilascio è stato annullato.',
    ])
    expect(said(facts({ inspection: null })).INSPECTION).toBe('Manca il collaudo finale: prima si controllano i capi.')
  })

  it('the quantity is said for the same reason as in English, whatever the reason is', () => {
    const inspection = { label: 'WO-0007 · 1', status: 'PASSED', lotSize: 6, releasedFrom: 0 }
    const both = (over: Partial<ReleaseFacts>) => {
      const input = facts(over)
      const check = withItalian(releaseChecks(input), input).find((entry) => entry.code === 'QUANTITY')!
      return [check.message, check.messageIt]
    }
    const looked = (more: object) => ({ ...inspection, looked: { garments: 3, released: 0, ...more } }) as ReleaseFacts['inspection']
    const cases: [Partial<ReleaseFacts>, RegExp, RegExp][] = [
      [{ quantity: 0 }, /at least one garment/, /almeno un capo/],
      [{ inspection: null }, /BLK 52|judged/, /manca il collaudo/],
      [{ quantity: null, inspection: { ...inspection, status: 'OPEN' } as ReleaseFacts['inspection'] }, /./, /collaudo valido e superato/],
      [{ quantity: 7, cell: { label: 'BLK 52', pieces: 5, netReleased: 2 } }, /BLK 52 has 3 garment/, /Di BLK 52 restano da rilasciare: 3\. Richiesti: 7\./],
      [{ quantity: null, cell: { label: 'BLK 52', pieces: 2, netReleased: 2 } }, /BLK 52 has 0 garment/, /non resta nessun capo/],
      [{ quantity: 5, inspection: looked({}) }, /looked at 3 garment.*3 of them/, /ha guardato 3 di BLK 52\. Ne restano da rilasciare: 3\. Richiesti: 5\./],
      [{ quantity: 1, inspection: looked({ garments: 0, nothing: true }) }, /names no basket/, /non dice quali cesti/],
      [{ quantity: 3, inspection: looked({ before: { garments: 2, release: 'REL-7' } }) }, /2 are released already \(REL-7\): 1 more/, /già rilasciati: 2 \(REL-7\)\. Ne possono uscire ancora: 1\./],
    ]
    // More than was planned, with an older release of other garments: the planned pieces stop it, not that release.
    const older = { cell: { label: 'BLK 52', pieces: 10, netReleased: 8, looked: { garments: 13, release: 'REL-7' } }, inspection: { ...inspection, lotSize: 8, looked: { garments: 8, released: 0 } } } as Partial<ReleaseFacts>
    cases.push([{ ...older, quantity: 4 }, /has 2 garment.*4 asked: 2 above the planned/, /restano da rilasciare: 2\. In più del previsto: 2\. Richiesti: 4\./])
    // Nothing planned is left: nothing can go, whatever was looked at.
    cases.push([{ ...older, quantity: null, cell: { ...older.cell!, pieces: 8 } }, /: 0 more can go/, /Ne possono uscire ancora: 0\./])
    for (const [over, en, it] of cases) {
      const [message, messageIt] = both(over)
      expect(message).toMatch(en)
      expect(messageIt).toMatch(it)
    }
  })

  it('a refusal carries both languages', () => {
    const input = facts({ labels: { printed: 0 } })
    expect(releaseRefusalIssues(withItalian(releaseChecks(input), input))[0]).toMatchObject({ path: 'checks/LABELS', words: { it: expect.stringContaining('manca l’etichetta') } })
  })
})
