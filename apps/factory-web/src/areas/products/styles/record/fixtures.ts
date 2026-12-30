import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { demoBom, demoCompliance, demoDuplicated, demoOffer, demoStyle, newStyle, PRIVATE_LABEL_BRAND, recordModel, REV, REVISIONS, SCALES, SIZES, STYLE_ID } from '../demo/fixtures'
import { blankDraft, draftFor } from '../duplicate/duplicate-model'
import type { StyleRecordViewModel } from './record-model'
// B-TH-261: the studio with its docked thread (RecordFrame).
import { StyleDesign } from '../demo/fixtures'

/**
 * SCR-041 the Style studio — Overview & variants (B-TH-261: Overview and Colourways & sizes in one tab), on RecordFrame: the band
 * in the shell's row (ONE pill, the revision in view, release held with its reason), the release / revision / archive pop-ups, the
 * style's thread docked beside every tab (Activity's tools in its "⋯"; a private-label style's with its brand, our own
 * collection's notes only), one notice, and every state. Made-up data only (demo/fixtures.ts): the jacket DEMO-JKT-01 with
 * revision 2 released and revision 3 in draft (2 things before its release: leather size 58 has no quantity, the zip has no colour
 * for ANTR).
 */

const owner = recordModel('owner')
const released = [REVISIONS[1]!, REVISIONS[2]!]
const ready = recordModel('owner', { bom: { status: 'ready', value: demoBom({ complete: true }) } })
const offer = demoOffer()
const heldOffer = demoOffer({ held: true, dropped: ['58'], ofCustomers: 2 })
const duplicate = { source: { id: STYLE_ID, code: 'DEMO-JKT-01', name: 'Giacca Touring Demo' }, offer: { status: 'ready' as const, value: offer }, draft: { ...draftFor(offer), code: 'DEMO-JKT-01-SS', name: 'Giacca Touring Demo Estiva', season: 'SS28' }, busy: false, problem: null, refused: [], done: null }

const plainStyle = owner.style?.status === 'ready' ? { ...owner.style, value: { ...owner.style.value, ppeCategory: 'NOT_PPE' as const, ppeStandard: null, ppeClass: null } } : owner.style

const plainGoods = plainStyle?.status === 'ready' ? { ...plainStyle, value: { ...plainStyle.value, productType: 'OTHER' as const, protectionSaid: true } } : plainStyle

export const designScreen = defineDesignScreen<StyleRecordViewModel>({
  screen: 'SCR-041',
  title: 'Style studio: Overview & variants',
  view: StyleDesign,
  cases: [
    { id: 'overview-owner', label: 'Owner: draft version 3 in view', model: owner, note: 'Release version 3 is held with "2 things to fix first"; r opens the check anyway. The side says what blocks and links each to its tab.' },
    { id: 'overview-product', label: 'Product office', model: recordModel('product') },
    { id: 'overview-production', label: 'Production manager (no cost)', model: recordModel('production'), note: 'Same studio; the Cost tab shows structure only (part 2).' },
    { id: 'overview-sales', label: 'Sales (reads)', model: recordModel('sales'), note: 'Identity drawn as text ("You can view, not change"); no BOM, routing or compliance tabs: the role does not read them.' },
    { id: 'overview-other-type', label: 'Other goods with a "no" become a jacket: the question is open again', model: recordModel('owner', { style: plainGoods, identityDraft: { productType: 'JACKET' } }) },
    { id: 'overview-editing', label: 'Identity being changed', model: recordModel('owner', { identityDraft: { name: 'Giacca Touring Demo Evo', season: 'SS28' } }), note: 'The save bar counts the changes; ⌘S saves; leaving asks first.' },
    { id: 'overview-becomes-protective', label: 'A product that protected nobody becomes protective: what that means is said', model: { ...recordModel('owner', { identityDraft: { ppeCategory: 'CATEGORY_II', ppeStandard: null, ppeClass: null } }), style: plainStyle } },
    { id: 'overview-not-said', label: 'Nobody said yet if it protects the rider', model: recordModel('owner', { style: { status: 'ready', value: demoStyle({ protectionSaid: false, ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: null, ppeClass: null } }) } }) },
    { id: 'overview-no-reason', label: 'Somebody said that it does not protect, without a reason', model: recordModel('owner', { style: { status: 'ready', value: demoStyle({ protectionSaid: true, unsureNo: true, ppe: { ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null } }) } }) },
    { id: 'compliance-not-said', label: 'Compliance: nobody said yet if it protects', model: recordModel('owner', { tab: 'compliance', style: { status: 'ready', value: demoStyle({ protectionSaid: false, ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: null, ppeClass: null } }) } }) },
    { id: 'overview-ready', label: 'Draft ready to release', model: ready, note: 'Release version 3 is the primary; the check passes.' },
    { id: 'overview-released', label: 'No draft: version 2 released', model: recordModel('owner', { style: { status: 'ready', value: demoStyle({ revisions: released }) }, revisionId: REV.r2, bom: { status: 'ready', value: demoBom({ revision: REVISIONS[1] }) } }), note: 'The primary becomes "Start version 3".' },
    { id: 'overview-new', label: 'A brand-new style', model: recordModel('owner', { style: { status: 'ready', value: newStyle() }, revisionId: REV.r1, bom: { status: 'ready', value: demoBom({ revision: { ...REVISIONS[2]!, status: 'DRAFT' }, empty: true }) }, compliance: { status: 'idle' } }), note: 'Version 1 is an empty draft; what it lacks links to its tab.' },
    { id: 'release-held', label: 'Release check: blocked', model: recordModel('owner', { dialog: { kind: 'release' } }), note: 'Every blocker in our words with Fix; the button is held with the first reason.' },
    { id: 'release-ready', label: 'Release check: passes', model: { ...ready, dialog: { kind: 'release' } }, note: 'What happens, in words; compliance points that stop production or shipping are said, not refused.' },
    { id: 'start-revision', label: 'Start version 3', model: recordModel('owner', { style: { status: 'ready', value: demoStyle({ revisions: released }) }, revisionId: REV.r2, dialog: { kind: 'startRevision' } }) },
    { id: 'abandon', label: 'Abandon the draft', model: recordModel('owner', { dialog: { kind: 'abandon' } }) },
    { id: 'archive', label: 'Archive the style', model: recordModel('owner', { dialog: { kind: 'archive' } }) },
    { id: 'archived', label: 'Archived style', model: recordModel('owner', { style: { status: 'ready', value: demoStyle({ status: 'ARCHIVED' }) } }), note: 'Read only; Reactivate in ⋯.' },
    { id: 'price-everyone', label: 'What it costs: one price for every customer, beside the agreed ones', model: { ...owner, everyone: { price: '480', currency: 'EUR', listHref: '/w/SEED/sales/price-lists/demo?tab=prices', priced: true } } },
    // owb-pd4 (steps 4.2, 4.3): the Overview in the section kit per person.
    { id: 'pd4-designer', label: 'owb-pd4: the designer (draft 3 in view)', model: recordModel('designer'), note: 'Tabs: Overview, Sizes, Materials, Tech pack, Compliance (held: no certificates right), Patterns, Versions. Product facts › Change on the draft; no Release (not his), no Duplicate, no Archive; no agreed prices; no Where it is used until his orders are read.' },
    { id: 'pd4-sales', label: 'owb-pd4: sales (reads)', model: recordModel('sales'), note: 'Tabs: Overview, Sizes, Compliance, Versions. No main button; How it is made as departments (no minutes); Where it is used with the orders\' states.' },
    { id: 'variants-owner', label: 'Overview & variants: the range, colourways and SKU matrix', model: recordModel('owner', { tab: 'overview' }), note: 'Range card, colourways beside the body measures, the SKU matrix (Space / Shift+Space / arrows / Enter). Size 58 is not covered by the certificate: flagged.' },
    { id: 'variants-range', label: 'Range being changed (owb-pd4: on the Sizes tab)', model: recordModel('owner', { tab: 'sizes', rangeDraft: { sizeScaleId: SCALES[0]!.id, sizes: [...SIZES.slice(1), '60'], baseSize: '52' } }), note: 'Before Apply: adds 60 (3 SKUs), takes out 46 (3 SKUs off, never deleted).' },
    { id: 'variants-missing', label: 'SKUs to generate', model: recordModel('owner', { tab: 'overview', style: { status: 'ready', value: demoStyle({ missing: ['ROSSO:56', 'ROSSO:58'] }) } }), note: 'Generate 2 SKUs is the card\'s primary.' },
    { id: 'generate', label: 'Generate SKUs', model: recordModel('owner', { tab: 'overview', style: { status: 'ready', value: demoStyle({ missing: ['ROSSO:56', 'ROSSO:58'] }) }, dialog: { kind: 'generate' } }) },
    { id: 'colourway-add', label: 'Add a colourway', model: recordModel('owner', { tab: 'overview', dialog: { kind: 'colourway', colourwayId: null } }) },
    { id: 'colourway-edit', label: 'Edit a colourway in use', model: recordModel('owner', { tab: 'overview', dialog: { kind: 'colourway', colourwayId: demoStyle().colourways[0]!.id } }), note: 'Its code is fixed: SKUs and orders name it.' },
    { id: 'variants-sales', label: 'Overview & variants (sales)', model: recordModel('sales', { tab: 'overview' }), note: 'Read only: the chips are the range; every change is held with its reason.' },
    { id: 'variants-empty', label: 'Overview & variants: nothing yet', model: recordModel('owner', { tab: 'overview', style: { status: 'ready', value: newStyle() }, revisionId: REV.r1, compliance: { status: 'idle' } }) },
    // ---- B-TH-261: the thread docked (the rule of picture 38); Activity is gone, its tools are in the thread's "⋯" (R-ACT).
    { id: 'thread-docked', label: 'TH-6 · Our own collection: the thread docked beside the tab (office notes only)', model: owner, note: 'The band sits in the shell’s band row with ONE pill; the thread is docked at 40 % (one third on Overview & variants, Sizes, BOM and Cost under 1600 px), sticky while the body scrolls, ⌘J hides it. Our own collection has no party: notes only, never shared with a customer. Its "⋯" holds Activity’s tools (Add task, Ask a partner to approve, Share with a partner, Followers, Remind me); History is View › Changes. An old ?tab=activity lands here with the thread open; ?tab=variants and ?tab=files land on their tabs.' },
    { id: 'thread-private-label', label: 'TH-6 · A private-label style: its thread is its brand’s only (Reply to Esempio Moto)', model: recordModel('owner', { style: { status: 'ready', value: { ...demoStyle(), brand: PRIVATE_LABEL_BRAND } } }), note: 'The style is made for one brand: Reply and Share reach that brand only; no other customer is ever offered.' },
    { id: 'thread-made-from', label: 'TH-6 · A draft made from a request: “Made from INQ-… — Open” in the band', model: recordModel('owner', { style: { status: 'ready', value: { ...demoStyle(), status: 'DRAFT', brand: PRIVATE_LABEL_BRAND } }, madeFrom: { inquiryId: '0190f0e2-7777-7000-8000-000000000007', number: 'INQ-2026-0007' } }), note: 'Read only with sales.inquiries.view (Make style draft, B-TH-026); it opens the request in Sales › Incoming.' },
    { id: 'thread-no-right', label: 'TH-6 · Without threads.read: no thread beside the tabs (no Thread button)', model: recordModel('owner', { can: { ...recordModel('owner').can, thread: false } }) },
    { id: 'notices', label: 'TH-6 · One notice: a refusal shows, the archived and changed-elsewhere notices wait behind "2 more notices"', model: recordModel('owner', { style: { status: 'ready', value: demoStyle({ status: 'ARCHIVED' }) }, changed: { at: '2026-10-29T09:20:00.000Z' }, notice: { key: 'problem.write.moved', tone: 'danger' }, save: { state: 'failed', at: null } }) },
    { id: 'changed', label: 'Changed by someone else', model: recordModel('owner', { changed: { at: '2026-10-29T09:20:00.000Z' }, dialog: { kind: 'colourway', colourwayId: null } }) },
    { id: 'refused', label: 'A write refused', model: recordModel('owner', { notice: { key: 'problem.write.moved', tone: 'danger' }, save: { state: 'failed', at: null } }) },
    { id: 'compliance-failed', label: 'One part failed to load', model: recordModel('owner', { compliance: { status: 'error', problem: 'problem.read.unavailable' } }), note: 'The rest of the record stays usable.' },
    { id: 'loading', label: 'Loading', model: recordModel('owner', { style: { status: 'loading' } }) },
    { id: 'error', label: 'Could not open', model: recordModel('owner', { style: { status: 'error', problem: 'problem.read.unavailable' } }) },
    { id: 'not-found', label: 'Not found', model: recordModel('owner', { style: { status: 'not_found' } }) },
    { id: 'no-permission', label: 'No access', model: recordModel('sales', { style: { status: 'forbidden' } }) },
    { id: 'customs', label: 'W2a: customs and origin', model: owner, note: 'On the identity card: HS / CN code 4203 10 00, origin Italy (IT), net mass 1,85 kg per garment — what Intrastat and the export papers read.' },
    { id: 'customs-editing', label: 'W2a: customs being changed', model: recordModel('owner', { identityDraft: { hsCode: '6201.40', originCountry: 'RO', netMassKg: '2,1' } }), note: 'Dots and spaces are fine (kept as digits); either decimal sign; the save bar counts the changes.' },
    { id: 'customs-invalid', label: 'W2a: customs refused before the save', model: recordModel('owner', { identityDraft: { hsCode: '7701', originCountry: 'EU', netMassKg: '0' } }), note: 'Said at each field in our words (not a chapter of the HS; a country, not the EU; above 0 kg); Save held with the count.' },
    { id: 'customs-refused', label: 'W2a: customs refused by the server', model: recordModel('owner', { notice: { key: 'problem.write.invalid', tone: 'danger' }, refused: ['body/hsCode'], save: { state: 'failed', at: null } }) },
    { id: 'customs-sales', label: 'W2a: customs (sales reads)', model: recordModel('sales'), note: 'Drawn as text with the rest of the identity.' },
    { id: 'customs-empty', label: 'W2a: no customs data yet', model: recordModel('owner', { style: { status: 'ready', value: newStyle() }, revisionId: REV.r1, bom: { status: 'ready', value: demoBom({ revision: { ...REVISIONS[2]!, status: 'DRAFT' }, empty: true }) }, compliance: { status: 'idle' } }) },
    { id: 'duplicate', label: 'W2a: Duplicate style (band ⋯)', model: recordModel('owner', { duplicate }), note: 'New code and name, parts with what each holds (8 BOM lines and 9 steps of version 2), labels from a shared label; pictures and options held (W2b); ⌘↵ duplicates.' },
    // owb-pd-wf1 (walk O11): the dialog's states moved here from the products list (A new product has no "start from" foot any more).
    { id: 'duplicate-held', label: 'W2a: Duplicate: parts held', model: recordModel('owner', { duplicate: { ...duplicate, offer: { status: 'ready', value: heldOffer }, draft: { ...draftFor(heldOffer), code: 'DEMO-JKT-01-SS', name: 'Giacca Touring Demo Estiva', season: '' } } }), note: 'Not made to measure; the label is the style\'s own (make one in Compliance); size 58 is archived in the scale: the copy leaves it out.' },
    { id: 'duplicate-loading', label: 'W2a: Duplicate: reading the offer', model: recordModel('owner', { duplicate: { ...duplicate, offer: { status: 'loading' }, draft: blankDraft() } }), note: 'Duplicate held: "Reading what the copy can take".' },
    { id: 'duplicate-refused', label: 'W2a: Duplicate: code taken', model: recordModel('owner', { duplicate: { ...duplicate, draft: { ...draftFor(offer), code: 'DEMO-JKT-02', name: 'Giacca Touring Demo Estiva', season: '' }, problem: 'problem.write.codeTaken', refused: ['code'] } }) },
    { id: 'duplicate-sales', label: 'W2a: Duplicate held (sales)', model: recordModel('sales', { duplicate }), note: 'Duplicate held: "Not in your role".' },
    { id: 'duplicate-done', label: 'W2a: the copy is made', model: recordModel('owner', { duplicate: { ...duplicate, done: demoDuplicated() } }), note: 'Open the copy; what it left out in our words.' },
    { id: 'compliance-docs', label: 'Release with documents missing', model: recordModel('owner', { bom: { status: 'ready', value: demoBom({ complete: true }) }, compliance: { status: 'ready', value: demoCompliance({ docs: 'missing' }) }, dialog: { kind: 'release' } }), note: 'The DoC and leaflet stop shipping, the certificate gap stops production of size 58: said in the check, not refused.' },
  ],
})
