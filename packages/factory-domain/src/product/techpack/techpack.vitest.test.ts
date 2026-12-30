import { describe, expect, it } from 'vitest'
import { techPackPaper } from './paper'
import { copyPartyProblem, defaultSections, keysOf, orderedSections, partnerForbiddenKey, READER_SECTIONS, sectionProblems, SECTION_WORDS, TECH_PACK_SECTIONS, type TechPackAudience } from './rules'
import { formatTechPackCode, readTechPackCode, scanVerdict, techPackAddress, techPackCodeHex, techPackCodeOf, type ScannedVersion, type ScanRevision } from './scan'
import { fingerprintTextOf, techPackViewOf, type BomLineFacts, type TechPackFacts } from './view'

/**
 * A made-up revision: one leather line with a supplier, a note and an alternate; a protector; a sewing step with minutes; a front
 * picture with a pin and a logo row on it. owr-s4-7s (round 38): no cost is ever a fact of a tech pack; eleven parts; the cuts.
 */
const LINE: BomLineFacts = {
  id: '01900000-0000-7000-8000-000000000001',
  seq: 10,
  depth: 0,
  section: 'SHELL',
  material: { code: 'SEED-LTH-100', name: 'Cowhide 1.2 mm', kind: 'LEATHER', approval: 'APPROVED' },
  placement: 'Body',
  qty: '12.5',
  uom: 'DM2',
  wastagePct: '15',
  sizeDependent: true,
  colourDependent: false,
  bySize: [
    { size: '50', qty: '12', gross: '13.8' },
    { size: '52', qty: '12.5', gross: '14.375' },
  ],
  colour: { code: 'BLK', name: 'Black' },
  colourwayOnly: null,
  colours: [],
  option: null,
  routingStep: null,
  subAssembly: null,
  customerSupplied: false,
  customerParty: null,
  kit: true,
  properties: null,
  note: 'Cut from the back of the hide',
  supplierParty: { code: 'SEED-SUP-1', name: 'Tannery Uno Srl' },
  alternateMaterials: [{ priority: 1, material: { code: 'SEED-LTH-110', name: 'Goat 1.1 mm' }, allowedWhen: 'WITH_APPROVAL' }],
  certifiedPart: false,
}

const PROTECTOR: BomLineFacts = {
  ...LINE,
  id: '01900000-0000-7000-8000-000000000002',
  seq: 20,
  section: 'PROTECTION',
  material: { code: 'SEED-PRO-300', name: 'Shoulder protector', kind: 'PROTECTOR', approval: 'PENDING' },
  placement: 'Shoulder pocket',
  qty: '2',
  uom: 'PCS',
  wastagePct: '0',
  sizeDependent: false,
  bySize: [],
  colour: null,
  kit: false,
  properties: { standard: 'EN 1621-1:2012', level: '2' },
  note: null,
  supplierParty: null,
  alternateMaterials: [],
  // owr-buildc-ce: its own certificate covers it as a part (made-up).
  certifiedPart: true,
}

const FACTS: TechPackFacts = {
  style: {
    id: '01900000-0000-7000-8000-0000000000aa',
    code: 'SEED-JKT-01',
    name: 'Touring jacket',
    productName: 'Touring jacket',
    shortDescription: 'A made-up touring jacket',
    longDescription: null,
    textLanguage: 'en',
    season: 'FW27',
    productType: 'JACKET',
    productTypeName: 'Seed jacket',
    brand: null,
    privateLabel: false,
    sizes: [
      { code: '50', label: '50' },
      { code: '52', label: '52' },
    ],
    baseSize: '52',
    lifecycle: 'DEVELOPMENT',
    gender: 'UNISEX',
    hsCode: '42031000',
    originCountry: 'IT',
  },
  revision: { id: '01900000-0000-7000-8000-0000000000bb', revision: 2, status: 'DRAFT', releasedAt: null, effectiveFrom: null, scope: 'every colourway and size', scopeColourways: [], scopeSizes: [], completenessPct: '70', output: '1 PCS', changeNote: 'New shoulder pocket' },
  inForce: { id: '01900000-0000-7000-8000-0000000000cc', revision: 1 },
  pictures: [
    { id: '01900000-0000-7000-8000-0000000000d1', kind: 'SKETCH', view: 'FRONT', ofRevision: false, colourway: null, caption: 'Front flat', isMain: false, fileId: '01900000-0000-7000-8000-0000000000e1', callouts: [{ n: 1, x: '0.5', y: '0.3', text: 'Zip garage' }] },
    { id: '01900000-0000-7000-8000-0000000000d2', kind: 'PAGE', view: null, ofRevision: true, colourway: null, caption: 'Shoulder', isMain: false, fileId: '01900000-0000-7000-8000-0000000000e2', callouts: [{ n: 1, x: '0.4', y: '0.2', text: 'Double stitch, 4 mm' }] },
  ],
  artwork: [
    { letter: 'A', name: 'Club logo', place: { key: 'chestL', words: 'Left chest', view: 'FRONT', x: 61.7, y: 35 }, widthMm: 80, heightMm: 40, method: 'PRINT', colourRef: 'Pantone 186 C', gaps: [] },
    { letter: 'B', name: 'Number plate', place: null, widthMm: null, heightMm: null, method: 'PATCH', colourRef: null, gaps: ['Logo B (Number plate) has no place and no size'] },
  ],
  patterns: [{ id: '01900000-0000-7000-8000-0000000000f1', kind: 'PATTERN', format: 'DXF_AAMA', sizes: [], note: null, fileId: '01900000-0000-7000-8000-0000000000f2', fileName: 'jacket.dxf' }],
  lines: [LINE, PROTECTOR],
  colourways: [{ id: '01900000-0000-7000-8000-000000000101', code: 'BLK', name: 'Black', status: 'ACTIVE', colour: { code: 'RAL9005', name: 'Jet black', system: 'RAL', reference: '9005' }, description: null, colours: [] }],
  sizeSpec: {
    status: 'APPROVED',
    approved: true,
    approvedAt: '2026-11-01T10:00:00.000Z',
    baseSize: '52',
    gradeRule: 'SEED-GR-JKT',
    sizes: ['50', '52'],
    points: [{ code: 'CHEST_W', name: 'Chest width', unit: 'CM', howTo: null, values: [{ size: '50', nominal: '56', minus: '1', plus: '1', words: '56 ± 1 cm' }, { size: '52', nominal: '58', minus: '1', plus: '1', words: '58 ± 1 cm' }] }],
    missing: 0,
    words: '1 point(s) × 2 size(s), base size 52 · nothing missing · approved',
  },
  construction: {
    steps: [
      {
        seq: 10,
        code: 'SEW',
        name: 'Sew the body',
        department: 'Sewing',
        workCentre: 'SEWING',
        instructions: null,
        forCells: null,
        settings: [{ seq: 1, machineClass: 'Lockstitch', stitchType: '301', needle: '134 LR', thread: 'Tkt 40', stitchesPerCm: '4', tension: null, foot: null, notes: null, line: 'Lockstitch · 301 · 134 LR · Tkt 40 · 4 per cm' }],
        checkpoint: null,
        instruction: { number: 'WI-0001', version: 2, steps: [{ code: 'SEAM_ALLOWANCE', words: 'Keep a 10 mm seam allowance', safety: null, critical: true, required: false, media: 1 }] },
        subcontracted: true,
        standardMinutes: '13.75',
        workshopParty: { code: 'SC-W1', name: 'Workshop Srl' },
      },
    ],
  },
  labels: { template: null, branding: null },
  protection: {
    classification: { category: 'CATEGORY_II', standard: 'EN 17092-4:2020', ppeClass: 'A', words: 'Category II PPE' },
    placements: [{ seq: 1, pocket: 'SHOULDER', protector: { code: 'SEED-PRO-300', name: 'Shoulder protector' }, standard: 'EN 1621-1:2012', level: '2', sizes: [], positionNote: null }],
    coverage: { required: true, covered: 4, notCovered: 0, words: 'Covered: every colourway and size.' },
    certificates: [],
    tests: [{ test: 'SEAM_STRENGTH', name: 'Main back seam', standardClause: null, frequency: 'YEARLY', dueOn: '2027-01-15', result: 'PASS', testedOn: '2026-10-01', reportNumber: 'SEED-LAB-1', hasReport: true, resultNote: null, testedBy: 'Lab person' }],
  },
  compliance: { words: 'Category II PPE', classification: { category: 'CATEGORY_II', standard: 'EN 17092-4:2020', ppeClass: 'A' }, documentsRequired: true, documents: [], blockers: [], scope: 'every colourway and size', certifiedParts: ['Shoulder protector'], certificateStates: ['DRAFT', 'VALID'] },
  revisions: [{ revision: 1, status: 'RELEASED', releasedAt: '2026-10-01T09:00:00.000Z', effectiveFrom: '2026-10-01', effectiveTo: null, changeNote: 'First release', releasedBy: 'Office person' }],
  versions: [{ id: '01900000-0000-7000-8000-000000000201', version: 1, audience: 'INTERNAL', language: 'it', code: '00000000G1', createdAt: '2026-11-01T10:00:00.000Z', createdBy: 'Office person' }],
}

const viewFor = (audience: TechPackAudience, notAllowed = {}) => techPackViewOf(FACTS, { audience, language: 'en', sections: [...TECH_PACK_SECTIONS], notAllowed })
const META = { version: 3, label: '2.2', printedAt: new Date('2026-11-10T09:30:00.000Z'), timeZone: 'Europe/Rome', qr: 'https://factory.example/tech-pack/01ABCDEFGH', code: 'TP 01ABC-DEFGH', party: null }

describe('the parts and the readers (owr-s4-7s, round 38 TECH_PARTS, TECH_DEF)', () => {
  it('has the design\'s eleven parts in its order, PROTECTION before LABELS, ARTWORK third', () => {
    expect([...TECH_PACK_SECTIONS]).toEqual(['COVER', 'SKETCHES', 'ARTWORK', 'BOM', 'COLOURWAYS', 'SIZE_SPEC', 'CONSTRUCTION', 'PROTECTION', 'LABELS', 'COMPLIANCE', 'REVISION_LOG'])
    expect(TECH_PACK_SECTIONS.map((section) => SECTION_WORDS[section])).toEqual(['Cover', 'Pictures with pins', 'Logos and artwork', 'Materials', 'Colours', 'Sizes', 'How it is made', 'Panels and protection', 'Labels and packing', 'Compliance', 'What changed'])
  })

  it('takes each reader\'s default parts: factory all, workshop no Compliance and no What changed, customer no How it is made and no What changed', () => {
    expect(defaultSections('INTERNAL')).toEqual([...TECH_PACK_SECTIONS])
    expect(defaultSections('SUBCONTRACTOR')).toEqual(['COVER', 'SKETCHES', 'ARTWORK', 'BOM', 'COLOURWAYS', 'SIZE_SPEC', 'CONSTRUCTION', 'PROTECTION', 'LABELS'])
    expect(READER_SECTIONS.BRAND).toEqual(['COVER', 'SKETCHES', 'ARTWORK', 'BOM', 'COLOURWAYS', 'SIZE_SPEC', 'PROTECTION', 'LABELS', 'COMPLIANCE'])
  })

  it('cuts the customer\'s copy: no factory code, of the route the names of the steps and their department only; a workshop reads the brand as its code', () => {
    const brand = techPackViewOf({ ...FACTS, style: { ...FACTS.style, brand: { code: 'SEED-C1', name: 'Seed Brand One' } } }, { audience: 'BRAND', language: 'en', sections: [...TECH_PACK_SECTIONS], notAllowed: {} })
    expect(brand.style).not.toHaveProperty('code')
    expect(brand.style.brand).toEqual({ code: 'SEED-C1', name: 'Seed Brand One' })
    for (const step of brand.construction!.steps) expect(Object.keys(step).sort()).toEqual(['department', 'name', 'seq'])
    expect(brand.construction).toMatchObject({ pages: [], patterns: [] })
    const workshop = techPackViewOf({ ...FACTS, style: { ...FACTS.style, brand: { code: 'SEED-C1', name: 'Seed Brand One' } } }, { audience: 'SUBCONTRACTOR', language: 'en', sections: [...TECH_PACK_SECTIONS], notAllowed: {} })
    expect(workshop.style).toMatchObject({ code: 'SEED-JKT-01', brand: { code: 'SEED-C1' } })
    expect(workshop.style.brand).not.toHaveProperty('name')
    expect(workshop.construction!.steps[0]).toMatchObject({ code: 'SEW', department: 'Sewing' })
    expect(workshop.construction!.steps[0]).not.toHaveProperty('standardMinutes')
  })

  it('gives every reader the logo rows (letters, places, gaps) and the pictures their view', () => {
    for (const audience of ['INTERNAL', 'SUBCONTRACTOR', 'BRAND'] as const) {
      const view = viewFor(audience)
      expect(view.artwork!.map((row) => [row.letter, row.place?.key ?? null, row.gaps])).toEqual([
        ['A', 'chestL', []],
        ['B', null, ['Logo B (Number plate) has no place and no size']],
      ])
      expect(view.sketches!.map((picture) => picture.view)).toEqual(['FRONT'])
    }
  })
})

describe('the audiences (PRD-133; owr-s4-7s: NO reader gets a price or a cost)', () => {
  it('gives the office everything but money: no cost key, MONEY left out', () => {
    const view = viewFor('INTERNAL')
    const line = view.bom!.sections[0]!.lines[0]!
    expect(line).toMatchObject({ note: 'Cut from the back of the hide', kit: true, supplierParty: { code: 'SEED-SUP-1' }, material: { approval: 'APPROVED' } })
    expect([...keysOf(view)].filter((key) => key === 'unitCost' || key === 'lineCost')).toEqual([])
    expect(line.alternateMaterials).toHaveLength(1)
    expect(view.construction!.steps[0]).toMatchObject({ standardMinutes: '13.75', workshopParty: { code: 'SC-W1' }, department: 'Sewing' })
    expect(view.revision.changeNote).toBe('New shoulder pocket')
    expect(view.versions).toHaveLength(1)
    expect(view.leftOut.map((entry) => entry.kind)).toEqual(['MONEY'])
  })

  it.each(['SUBCONTRACTOR', 'BRAND'] as const)('leaves every money, minutes, supplier, alternate, approval and person key out of a %s copy', (audience) => {
    const view = viewFor(audience)
    const forbidden = [...keysOf(view)].filter(partnerForbiddenKey)
    expect(forbidden).toEqual([])
    expect(JSON.stringify(view)).not.toMatch(/Tannery Uno|Workshop Srl|Office person|Lab person|13\.75|Cut from the back|New shoulder pocket/)
    expect(view.leftOut.map((entry) => entry.kind)).toEqual(expect.arrayContaining(['MONEY', 'MINUTES', 'SUPPLIERS', 'PEOPLE', 'INTERNAL_NOTES']))
    // The paper of a partner copy says none of it either.
    const paper = techPackPaper(view, META)
    expect([...keysOf(paper)].filter(partnerForbiddenKey)).toEqual([])
    expect(JSON.stringify(paper)).not.toMatch(/Tannery Uno|Workshop Srl|Office person|Lab person/)
  })

  it('keeps the workshop the kit mark but no office note (owr-s4-7s: "a workshop gets no office note"); the brand gets neither, and no change note', () => {
    const workshop = viewFor('SUBCONTRACTOR')
    expect(workshop.bom!.sections[0]!.lines[0]).toMatchObject({ kit: true })
    expect(workshop.bom!.sections[0]!.lines[0]).not.toHaveProperty('note')
    expect(workshop.revision).not.toHaveProperty('changeNote')
    const brand = viewFor('BRAND')
    expect(brand.bom!.sections[0]!.lines[0]).not.toHaveProperty('note')
    expect(brand.bom!.sections[0]!.lines[0]).not.toHaveProperty('kit')
    expect(brand.revision).not.toHaveProperty('changeNote')
    expect(brand.revisionLog![0]).not.toHaveProperty('changeNote')
    expect(brand.versions).toEqual([])
  })

  it('shows a section the caller may not see as not allowed, with why, and never its content', () => {
    const view = viewFor('INTERNAL', { CONSTRUCTION: 'The construction section shows the routing: it needs the right to see the routing.' })
    expect(view.construction).toBeNull()
    expect(view.sections.find((entry) => entry.section === 'CONSTRUCTION')).toMatchObject({ allowed: false, included: false, why: 'The construction section shows the routing: it needs the right to see the routing.' })
    const some = techPackViewOf(FACTS, { audience: 'INTERNAL', language: 'en', sections: orderedSections(['SIZE_SPEC', 'BOM']), notAllowed: {} })
    expect(some.sections.filter((entry) => entry.included).map((entry) => entry.section)).toEqual(['BOM', 'SIZE_SPEC'])
    expect([some.sketches, some.construction, some.protection]).toEqual([null, null, null])
  })

  it('owr-buildc-f12 (W12): the parts of the certificate travel in Compliance to every reader who gets it — a copy of their names, never more; held or not asked: no Compliance', () => {
    for (const audience of ['INTERNAL', 'BRAND'] as const) expect(viewFor(audience).compliance!.certifiedParts).toEqual(['Shoulder protector'])
    const view = viewFor('INTERNAL')
    expect(view.compliance!.certifiedParts).not.toBe(FACTS.compliance!.certifiedParts)
    expect(viewFor('INTERNAL', { COMPLIANCE: 'Not in your access.' }).compliance).toBeNull()
    expect(techPackViewOf(FACTS, { audience: 'INTERNAL', language: 'en', sections: orderedSections(['BOM']), notAllowed: {} }).compliance).toBeNull()
  })

  it('owr-buildc-ce (points 1 and 4): the certificate states travel in Compliance (states only, a copy); every reader gets each line\'s CE part flag, a yes / no', () => {
    for (const audience of ['INTERNAL', 'BRAND'] as const) expect(viewFor(audience).compliance!.certificateStates).toEqual(['DRAFT', 'VALID'])
    expect(viewFor('INTERNAL').compliance!.certificateStates).not.toBe(FACTS.compliance!.certificateStates)
    expect(viewFor('INTERNAL', { COMPLIANCE: 'Not in your access.' }).compliance).toBeNull()
    for (const audience of ['INTERNAL', 'BRAND', 'SUBCONTRACTOR'] as const) {
      const view = viewFor(audience)
      const lines = (view.bom?.sections ?? []).flatMap((section) => section.lines)
      expect(lines.find((line) => line.material.code === 'SEED-PRO-300')?.certifiedPart, audience).toBe(true)
      expect(lines.find((line) => line.material.code === 'SEED-LTH-100')?.certifiedPart, audience).toBe(false)
    }
  })

  it('fingerprints what a copy says: the same view the same text, money and stored versions left out, another audience another text', () => {
    const internal = viewFor('INTERNAL')
    expect(fingerprintTextOf(internal, null)).toBe(fingerprintTextOf(viewFor('INTERNAL'), null))
    expect(fingerprintTextOf(internal, null)).not.toMatch(/unitCost|lineCost|"versions"/)
    expect(fingerprintTextOf(internal, null)).not.toBe(fingerprintTextOf(viewFor('SUBCONTRACTOR'), null))
    expect(fingerprintTextOf(viewFor('SUBCONTRACTOR'), null)).not.toBe(fingerprintTextOf(viewFor('SUBCONTRACTOR'), { code: 'SC-W1', name: 'Workshop Srl' }))
  })
})

describe('who a copy is for', () => {
  const style = { code: 'SEED-JKT-01', brandPartyId: null }
  const brand = { id: '01900000-0000-7000-8000-000000000301', code: 'SEED-C1', roles: ['CUSTOMER'], status: 'ACTIVE' }
  const workshop = { id: '01900000-0000-7000-8000-000000000302', code: 'SC-W1', roles: ['SUBCONTRACTOR'], status: 'ACTIVE' }
  it('names nobody on an internal copy, a party of the audience on a partner copy', () => {
    expect(copyPartyProblem('INTERNAL', style, null, false)).toBeNull()
    expect(copyPartyProblem('INTERNAL', style, brand, true)?.path).toBe('body/partyId')
    expect(copyPartyProblem('SUBCONTRACTOR', style, workshop, true)).toBeNull()
    expect(copyPartyProblem('SUBCONTRACTOR', style, brand, true)?.message).toMatch(/not a workshop/)
    expect(copyPartyProblem('BRAND', style, { ...brand, status: 'BLOCKED' }, true)?.message).toMatch(/blocked/)
  })
  it('gives a private-label style a brand copy only for its brand, named', () => {
    const own = { code: 'SEED-JKT-02', brandPartyId: brand.id }
    expect(copyPartyProblem('BRAND', own, null, false)?.message).toMatch(/say the brand/)
    expect(copyPartyProblem('BRAND', own, brand, true)).toBeNull()
    expect(copyPartyProblem('BRAND', own, { ...brand, id: '01900000-0000-7000-8000-000000000399', code: 'SEED-C2' }, true)?.message).toMatch(/another brand/)
  })
  it('refuses a section asked twice or not the caller’s, at its place', () => {
    // The part's ONE name since round 38 (#2282, owr-s4-7s: SECTION_WORDS.BOM = 'Materials').
    expect(sectionProblems(['BOM', 'BOM', 'CONSTRUCTION'], new Set(['BOM']), { CONSTRUCTION: 'Needs the routing.' })).toEqual([
      { path: 'body/sections/1', message: 'Materials is asked twice.', words: { en: 'Materials is asked twice.', it: 'La stessa parte è scelta due volte.' } },
      { path: 'body/sections/2', message: 'Needs the routing.' },
    ])
  })
})

describe('the QR to the current version (PRD-138)', () => {
  const id = '019a1b2c-3d4e-7f00-8a00-0123456789ab'
  it('codes the last 48 bits of the version id, read back however it is typed or scanned', () => {
    const code = techPackCodeOf(id)
    expect(code).toHaveLength(10)
    expect(techPackCodeHex(code)).toBe('0123456789ab')
    expect(readTechPackCode(formatTechPackCode(code))).toBe(code)
    expect(readTechPackCode(code.toLowerCase().replace(/0/g, 'o'))).toBe(code)
    const address = techPackAddress('https://factory.example/', code)
    expect(address).toBe(`https://factory.example/tech-pack/${code}`)
    expect(readTechPackCode(address)).toBe(code)
    expect([readTechPackCode('nonsense'), readTechPackCode('ZZZZZZZZZZ'), readTechPackCode('8000000000'), readTechPackCode(42)]).toEqual([null, null, null, null])
    // The largest 48 bits read back too (the first symbol goes up to 7).
    const top = techPackCodeOf('019a1b2c-3d4e-7f00-8a00-ffffffffffff')
    expect(top).toBe('7ZZZZZZZZZ')
    expect(techPackCodeHex(top)).toBe('ffffffffffff')
    expect(readTechPackCode(formatTechPackCode(top))).toBe(top)
  })

  const rev = (id: string, revision: number, status: ScanRevision['status']): ScanRevision => ({ id, revision, status })
  const version = (over: Partial<ScannedVersion>): ScannedVersion => ({ id: 'v', revisionId: 'r2', version: 1, audience: 'SUBCONTRACTOR', language: 'it', fingerprint: 'a', createdAt: '2026-11-10T09:00:00.000Z', ...over })
  it('says when a newer revision is in force, a newer version of the same audience says something else, or the page is current', () => {
    const page = version({ version: 2 })
    const r2 = rev('r2', 2, 'RELEASED')
    expect(scanVerdict(page, r2, [page], [rev('r1', 1, 'OBSOLETE'), r2]).state).toBe('CURRENT')
    // Another audience or the same contents again are not newer.
    expect(scanVerdict(page, r2, [page, version({ version: 3, audience: 'INTERNAL', fingerprint: 'b' }), version({ version: 4, fingerprint: 'a' })], [r2]).state).toBe('CURRENT')
    const newer = scanVerdict(page, r2, [page, version({ version: 5, fingerprint: 'c' })], [r2])
    expect(newer).toMatchObject({ state: 'NEWER_VERSION', newer: { version: 5 } })
    const r3 = rev('r3', 3, 'RELEASED')
    expect(scanVerdict(page, rev('r2', 2, 'OBSOLETE'), [page, version({ revisionId: 'r3', version: 6 })], [rev('r2', 2, 'OBSOLETE'), r3])).toMatchObject({ state: 'NEWER_REVISION', newer: { revision: 3, version: 6 } })
    expect(scanVerdict(page, rev('r2', 2, 'DRAFT'), [page], [rev('r1', 1, 'RELEASED'), rev('r2', 2, 'DRAFT')]).state).toBe('DRAFT')
    expect(scanVerdict(page, rev('r2', 2, 'OBSOLETE'), [page], [rev('r2', 2, 'OBSOLETE')]).state).toBe('OBSOLETE')
  })
})

describe('the paper (owr-s4-7s, round 38 techPdfPages)', () => {
  it('prints the design\'s head, the QR words, the eleven parts numbered with the Italian headings, and the no-price foot', () => {
    const paper = techPackPaper(techPackViewOf(FACTS, { audience: 'INTERNAL', language: 'it', sections: [...TECH_PACK_SECTIONS], notAllowed: {} }), META)
    expect(paper).toMatchObject({ title: 'SCHEDA TECNICA', styleLine: 'Touring jacket · SEED-JKT-01', versionLine: 'Versione 2 (bozza) · Copia 2.2', audienceLine: 'Per: Fabbrica', qr: META.qr, code: META.code, qrWords: ['Scansiona per la', 'versione più recente'] })
    expect(paper.footer.promise).toBe('Nessun prezzo e nessun costo in nessuna pagina.')
    expect(paper.sections.map((section) => section.section)).toEqual([...TECH_PACK_SECTIONS])
    expect(paper.sections.map((section) => section.title)).toEqual([
      '1 · Copertina', '2 · Immagini con note', '3 · Loghi e grafiche', '4 · Materiali', '5 · Colori', '6 · Taglie', '7 · Come si produce', '8 · Pannelli e protezioni', '9 · Etichette e imballaggio', '10 · Conformità', '11 · Modifiche',
    ])
    expect(paper.banner).toBe('La versione 2 è una bozza: può cambiare prima del rilascio.')
    // The office copy prints minutes and the workshop's name; the words a person typed stay as typed.
    expect(JSON.stringify(paper)).toMatch(/13\.75/)
    expect(JSON.stringify(paper)).toMatch(/Workshop Srl/)
    expect(JSON.stringify(paper)).toMatch(/Club logo/)
  })

  it('draws the logos on the FRONT picture, lists them (Logo · Where · Size · How · Colour reference) and says what a row lacks', () => {
    const paper = techPackPaper(viewFor('INTERNAL'), META)
    const pictures = paper.sections.find((section) => section.section === 'SKETCHES')!.blocks[0]!
    expect(pictures.kind === 'pictures' && pictures.pictures[0]!.marks).toEqual([{ letter: 'A', x: 0.617, y: 0.35 }])
    const art = paper.sections.find((section) => section.section === 'ARTWORK')!
    const table = art.blocks[0]!
    expect(table.kind === 'table' && table.table.columns.map((column) => column.label)).toEqual(['Logo', 'Where', 'Size', 'How', 'Colour reference'])
    expect(table.kind === 'table' && table.table.rows).toEqual([
      ['A · Club logo', 'Left chest', '80 × 40 mm', 'Print', 'Pantone 186 C'],
      ['B · Number plate', 'No place yet', 'No size yet', 'Patch', '—'],
    ])
    expect(art.blocks[1]).toEqual({ kind: 'notes', title: null, notes: ['Missing: Logo B (Number plate) has no place and no size'] })
    // A jacket says what each zone needs, and that it is a proposal.
    expect(JSON.stringify(paper.sections.find((section) => section.section === 'PROTECTION'))).toMatch(/What each zone needs.*A proposal: there is no known standard page for a leather suit\./)
  })

  it('never prints the factory\'s code on the customer\'s copy, nor a price on any copy', () => {
    for (const audience of ['INTERNAL', 'SUBCONTRACTOR', 'BRAND'] as const) {
      const paper = techPackPaper(viewFor(audience), META)
      expect(paper.footer.promise).toBe('No price and no cost on any page.')
      expect(paper.audienceLine).toBe(`For: ${{ INTERNAL: 'Factory', SUBCONTRACTOR: 'Workshop', BRAND: 'Customer' }[audience]}`)
      expect(JSON.stringify(paper)).not.toMatch(/€|unitCost|lineCost/)
    }
    const customer = techPackPaper(viewFor('BRAND'), META)
    expect(customer.styleLine).toBe('Touring jacket')
    expect(JSON.stringify(customer)).not.toContain('SEED-JKT-01')
  })

  // owr-s4-29 (F1; DONE-S4 "Not done": the PDF printed `productTypeName ?? productType` and the copy's text name; the tab's cover was
  // aligned in owr-s4-14c / owr-s4-15b): the cover and every page name the product by its own name; the type is its name, else its kind.
  it('owr-s4-29: the product\'s own name on the cover and every page (never the copy\'s text name); the type\'s name, else its kind in words', () => {
    const texted: TechPackFacts = { ...FACTS, style: { ...FACTS.style, name: 'Giacca da turismo (testo)', productName: 'Touring jacket', productTypeName: null } }
    const coverFacts = (language: 'en' | 'it', facts: TechPackFacts = texted) => {
      const paper = techPackPaper(techPackViewOf(facts, { audience: 'INTERNAL', language, sections: [...TECH_PACK_SECTIONS], notAllowed: {} }), META)
      const block = paper.sections.find((section) => section.section === 'COVER')!.blocks[0]!
      return { paper, facts: block.kind === 'facts' ? Object.fromEntries(block.facts.map((fact) => [fact.label, fact.value])) : {} }
    }
    const en = coverFacts('en')
    expect(en.facts).toMatchObject({ Name: 'Touring jacket', 'Product type': 'Jacket' })
    expect(en.paper.styleLine).toBe('Touring jacket · SEED-JKT-01')
    expect(en.paper.meta.subject).toBe('Touring jacket · SEED-JKT-01')
    expect(JSON.stringify(en.paper)).not.toContain('Giacca da turismo (testo)')
    expect(JSON.stringify(en.paper)).not.toMatch(/"JACKET"/)
    expect(coverFacts('it').facts).toMatchObject({ Nome: 'Touring jacket', 'Tipo di prodotto': 'Giacca' })
    // a type with a name of its own is said by it (trimmed); a blank name falls back to the kind
    expect(coverFacts('en', { ...texted, style: { ...texted.style, productTypeName: '  Seed jacket ' } }).facts['Product type']).toBe('Seed jacket')
    expect(coverFacts('en', { ...texted, style: { ...texted.style, productType: 'SUIT', productTypeName: '  ' } }).facts['Product type']).toBe('Race suit')
    // the customer's copy: no code, the same name
    const customer = techPackPaper(techPackViewOf(texted, { audience: 'BRAND', language: 'en', sections: [...TECH_PACK_SECTIONS], notAllowed: {} }), META)
    expect([customer.styleLine, customer.meta.title]).toEqual(['Touring jacket', `TECH PACK Touring jacket ${META.label}`])
  })
})
