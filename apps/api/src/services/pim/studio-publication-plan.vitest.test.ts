import { beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ destination: vi.fn(), listingRead: vi.fn(), products: vi.fn(), resolve: vi.fn(), excluded: vi.fn(), languages: vi.fn(), closed: vi.fn(), connection: vi.fn(),
  snapshots: vi.fn(), content: vi.fn() }))
vi.mock('../amazon-market-offer.service.js', () => ({ closedMarketSet: m.closed }))
vi.mock('../../db.js', () => ({ default: { product: { findMany: m.products }, channelListing: { findMany: m.listingRead }, productListingAlias: { findUnique: async () => ({ label: 'Summer' }) },
  // Delete and relist: no row here was deleted by Nexus unless a test says so (the facts read the delete records of draft-shaped rows).
  channelListingSnapshot: { findMany: (...args: unknown[]) => m.snapshots(...args) } } }))
vi.mock('./workspace-destination.js', () => ({ resolveWorkspaceDestination: m.destination, WorkspaceScopeError: class extends Error { constructor(message: string, public statusCode = 409) { super(message) } } }))
vi.mock('../connection-resolver.service.js', () => ({ resolveConnection: m.connection }))
vi.mock('./variation-excluded.js', () => ({ readExcludedListingIds: m.excluded }))
vi.mock('./mapping/resolve-batch.service.js', () => ({ resolveBatch: m.resolve }))
vi.mock('./market-languages.js', () => ({ marketLanguages: m.languages }))
// A-32 — the primary content language is pinned here, whatever a local .env says.
vi.mock('./content-locale.js', async (importOriginal) => ({ ...(await importOriginal<object>()), PRIMARY_CONTENT_LOCALE: 'it' }))
// The text rule (`rowTextProblems`) is proved in publish-review-gate's own tests; here: what a test says about the text, plus A-32's real rule.
vi.mock('./publish-review-gate.js', async () => {
  const { foreignOwnTextIssues } = await import('./foreign-own-text.js')
  return { rowTextProblems: (input: any) => [...m.content().map((i: any) => ({ ...i, severity: i.severity === 'ERROR' ? 'error' : 'warning' })),
    ...foreignOwnTextIssues({ ...input, marketLanguages: input.languages }).map(i => ({ ...i, severity: 'warning' }))]
    .filter(i => !(input.variationText && ['title', 'description'].includes(i.field))) }
})
import { readPublicationFacts, publicationScope, publicationDigest } from './studio-publication-plan.js'
import { permissionForRoute } from '../../lib/auth/permissions-manifest.js'
const scope = { channel: 'AMAZON', marketplace: 'IT', accountId: 'account-b', listingId: 'alias-parent' }
beforeEach(() => {
  vi.clearAllMocks(); m.destination.mockResolvedValue({ familyId: 'parent', accountId: 'account-b', aliasKey: 'summer' })
  m.closed.mockResolvedValue(new Set())
  m.snapshots.mockResolvedValue([]); m.content.mockReturnValue([])
  m.connection.mockResolvedValue({ displayName: 'Selected account', authStatus: 'connected' })
  m.languages.mockResolvedValue(['it', 'en'])
  m.products.mockResolvedValue([{ id: 'child', sku: 'CHILD', parentId: 'parent' }, { id: 'excluded', sku: 'EXCLUDED', parentId: 'parent' }, { id: 'parent', sku: 'PARENT', isParent: true }])
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent' }, { id: 'listing-child', productId: 'child' }, { id: 'listing-excluded', productId: 'excluded' }])
  m.excluded.mockResolvedValue(new Set(['listing-excluded']))
  m.resolve.mockImplementation(async ({ productIds }: any) => ({ products: productIds.map((productId: string) => ({ productId, sku: productId.toUpperCase(), cells: {} })), missingProductIds: [], catalogue: {} }))
})
it('loads and resolves only the selected account, alias and included family in every configured language', async () => {
  const facts = await readPublicationFacts('child', scope)
  expect(m.destination).toHaveBeenCalledWith({ productId: 'child', ...scope })
  expect(m.listingRead.mock.calls[0][0].where).toMatchObject({ channel: 'AMAZON', marketplace: 'IT', channelConnectionId: 'account-b', aliasKey: 'summer' })
  expect(facts.products.map(p => p.id)).toEqual(['parent', 'child']); expect(facts.excluded).toBe(1)
  expect(m.resolve.mock.calls.map(([r]) => r.locale)).toEqual(['it', 'en'])
  expect(m.resolve.mock.calls.every(([r]) => r.channelConnectionId === 'account-b' && r.aliasKey === 'summer' && r.productIds.join(',') === 'parent,child')).toBe(true)
})
it('makes changed mapping results invalidate the reviewed saved revision', async () => {
  const before = await readPublicationFacts('parent', scope)
  m.resolve.mockResolvedValue({ products: [{ productId: 'child', sku: 'CHILD', cells: { title: { value: 'Changed mapping', errors: ['Needs review'] } } }], missingProductIds: [], catalogue: {} })
  const after = await readPublicationFacts('parent', scope)
  expect(after.revision).not.toBe(before.revision)
  expect(after.issues).toContainEqual(expect.objectContaining({ sku: 'CHILD', field: 'title', severity: 'error' }))
})
it.each(['AMAZON', 'EBAY', 'ETSY'])('keeps new-listing offer requirements but does not block existing %s content on price or stock cells', async channel => {
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', externalListingId: 'existing' }, { id: 'listing-child', productId: 'child' }, { id: 'listing-excluded', productId: 'excluded' }])
  m.resolve.mockImplementation(async ({ productIds }: any) => ({ products: productIds.map((productId: string) => ({ productId, sku: productId.toUpperCase(), cells: {
    price: { value: null, sourceOwner: { label: 'Pricing' }, errors: ['Missing price'] },
    quantity: { value: -1, sourceOwner: { label: 'Inventory' }, errors: ['Invalid stock'] },
    title: { value: 'Title', errors: ['Review this title'] },
  } })), missingProductIds: [], catalogue: { fields: [] } }))
  const facts = await readPublicationFacts('parent', { ...scope, channel })
  expect(facts.issues.filter(i => i.productId === 'parent').map(i => i.field)).toEqual(['title', 'title'])
  expect(facts.issues.filter(i => i.productId === 'child').map(i => i.field)).toEqual(['price', 'quantity', 'title', 'price', 'quantity', 'title'])
})
it('names the account to reconnect: an Etsy shop by its name (its displayName is the login code), other channels as before', async () => {
  const reconnect = (name: string) => `Reconnect ${name} in Settings → Channels before publishing.`
  m.connection.mockResolvedValue({ displayName: 'a1b2c3d4e5f6g7h8', accountLabel: null, ebayStoreName: null, authStatus: 'needs_reauth',
    identity: { username: 'a1b2c3d4e5f6g7h8', storeName: 'Fake Etsy Shop', extra: { shopName: 'Fake Etsy Shop' } } })
  const etsy = await readPublicationFacts('parent', { ...scope, channel: 'ETSY', marketplace: 'GLOBAL' })
  expect(etsy.issues).toContainEqual({ severity: 'error', message: reconnect('Fake Etsy Shop') })
  expect(etsy.issues.some(issue => issue.message.includes('a1b2c3d4e5f6g7h8'))).toBe(false)
  m.connection.mockResolvedValue({ displayName: 'Store B', authStatus: 'needs_reauth' })
  expect((await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })).issues).toContainEqual({ severity: 'error', message: reconnect('Store B') })
})
it('skips and names a closed Amazon product before resolving its fields, retaining the open child and parent identity', async () => {
  m.closed.mockResolvedValue(new Set(['parent|IT']))
  const facts = await readPublicationFacts('parent', scope)
  expect(facts.products.map(p => p.id)).toEqual(['child'])
  expect(facts.parent.id).toBe('parent')
  expect(facts.listings.some(l => l.productId === 'parent')).toBe(true)
  expect(facts.skipped).toEqual([{ productId: 'parent', sku: 'PARENT', reason: 'Offer closed — not sent' }])
  expect(facts.issues.filter(i => i.severity === 'error')).toEqual([])
  expect(m.resolve.mock.calls.every(([r]) => r.productIds.join(',') === 'child')).toBe(true)
})
it('binds closed-offer changes into the review and does not skip another marketplace or eBay', async () => {
  const before = await readPublicationFacts('parent', scope)
  m.closed.mockResolvedValue(new Set(['child|IT']))
  expect((await readPublicationFacts('parent', scope)).revision).not.toBe(before.revision)
  m.closed.mockResolvedValue(new Set(['child|DE']))
  expect((await readPublicationFacts('parent', scope)).products.map(p => p.id)).toEqual(['parent', 'child'])
  m.closed.mockResolvedValue(new Set(['child|IT']))
  expect((await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })).products.map(p => p.id)).toEqual(['parent', 'child'])
})
it('preserves the saved revision when PostgreSQL JSON storage reorders scope keys', async () => {
  const before = await readPublicationFacts('parent', scope)
  const storedScope = { channel: scope.channel, accountId: scope.accountId, listingId: scope.listingId, marketplace: scope.marketplace }
  expect(Object.keys(storedScope)).not.toEqual(Object.keys(scope))
  expect((await readPublicationFacts('parent', storedScope)).revision).toBe(before.revision)
})
it('ignores object key order while retaining value, array-order and date changes in publication revisions', () => {
  const before = { price: 99, content: { bullets: ['First', 'Second'], date: new Date('2026-01-01') } }
  const stored = { content: { date: '2026-01-01T00:00:00.000Z', bullets: ['First', 'Second'] }, price: 99 }
  expect(publicationDigest(stored)).toBe(publicationDigest(before))
  expect(publicationDigest({ ...stored, price: 100 })).not.toBe(publicationDigest(before))
  expect(publicationDigest({ ...stored, content: { ...stored.content, bullets: ['Second', 'First'] } })).not.toBe(publicationDigest(before))
  expect(publicationDigest({ ...stored, content: { ...stored.content, date: '2026-01-02T00:00:00.000Z' } })).not.toBe(publicationDigest(before))
})
it('rejects incomplete and malformed publication coordinates', () => {
  for (const input of [null, {}, { ...scope, accountId: '' }, { ...scope, listingId: {} }]) expect(() => publicationScope(input)).toThrow()
  expect(publicationScope({ ...scope, channel: 'amazon', marketplace: 'it' })).toEqual(scope)
})
it('requires publish permission for every publication route, independently of product edit access', () => {
  for (const [method, path] of [['POST', '/api/products/:id/studio-publication/preview'], ['POST', '/api/products/:id/studio-publication/:reviewId/submit'], ['GET', '/api/products/:id/studio-publication/:reviewId']]) {
    expect(permissionForRoute(method, path)).toBe('products.publish')
  }
})

it('🔴 A-32 (R-30): a DE listing whose pinned own title is the Italian product text is named, as a warning', async () => {
  m.languages.mockResolvedValue(['de'])
  m.products.mockResolvedValue([{ id: 'child', sku: 'CHILD', parentId: 'parent', name: 'Giacca Italiana' }, { id: 'parent', sku: 'PARENT', isParent: true, name: 'Giacca Italiana' }])
  // The child pins its own title; the parent's listing follows the product (control: not named).
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', title: 'Giacca Italiana', followMasterTitle: true },
    { id: 'listing-child', productId: 'child', title: 'Giacca Italiana', followMasterTitle: false }])
  m.excluded.mockResolvedValue(new Set())
  const facts = await readPublicationFacts('child', { ...scope, marketplace: 'DE' })
  expect(facts.issues).toContainEqual(expect.objectContaining({ sku: 'CHILD', field: 'title', severity: 'warning' }))
  expect(facts.issues.filter(i => i.sku === 'PARENT')).toEqual([])
  // Control: the same data on a market that speaks Italian names nothing.
  m.languages.mockResolvedValue(['it'])
  expect((await readPublicationFacts('child', scope)).issues.filter(i => i.field === 'title')).toEqual([])
})

it('🔴 VTR step 0: a variant with NO listing row here is not included — the answer Information shows', async () => {
  // Information and the dock read `!!own && !excluded.has(own.id)` ("No listing record on this coordinate. Tick it to
  // create one as a draft."). Publish used to count the rowless variant IN, and on a live Amazon family that created a listing.
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent' }, { id: 'listing-excluded', productId: 'excluded' }])
  m.excluded.mockResolvedValue(new Set())
  const facts = await readPublicationFacts('parent', scope)
  expect(facts.products.map(p => p.id)).toEqual(['parent', 'excluded'])
  expect(facts.excluded).toBe(1)
  expect(m.resolve.mock.calls.every(([r]) => r.productIds.join(',') === 'parent,excluded')).toBe(true)
  // Every variant without a row: the family has nothing to publish, and says so.
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent' }])
  const empty = await readPublicationFacts('parent', scope)
  expect(empty.products.map(p => p.id)).toEqual(['parent'])
  expect(empty.issues).toContainEqual(expect.objectContaining({ severity: 'error', message: 'No variant is ticked for this place. Tick them on Variants, then check again.' }))
})

it('VTR step 0: the family root and a single product keep their answer — only a VARIANT needs its own row', async () => {
  m.products.mockResolvedValue([{ id: 'solo', sku: 'SOLO' }])
  m.destination.mockResolvedValue({ familyId: 'solo', accountId: 'account-b', aliasKey: 'summer' })
  m.listingRead.mockResolvedValue([])
  m.excluded.mockResolvedValue(new Set())
  const facts = await readPublicationFacts('solo', scope)
  expect(facts.products.map(p => p.id)).toEqual(['solo'])
  expect(facts.excluded).toBe(0)
})

// Draft listing safety — a still-draft's pause keeps it inert, and Publish is the one action allowed to send it.
const PAUSED = 'Listing sync is paused. Resume sync before sending changes.'
const stillDraft = { listingStatus: 'DRAFT', isPublished: false, externalListingId: null, syncPaused: true }
it('includes a paused still-draft Amazon row in the Publish plan — no refusal, its fields are resolved', async () => {
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', ...stillDraft }, { id: 'listing-child', productId: 'child', ...stillDraft }])
  m.excluded.mockResolvedValue(new Set())
  const facts = await readPublicationFacts('parent', scope)
  expect(facts.products.map(p => p.id)).toEqual(['parent', 'child'])
  expect(facts.issues.filter(i => i.severity === 'error')).toEqual([])
  expect(m.resolve.mock.calls.every(([r]) => r.productIds.join(',') === 'parent,child')).toBe(true)
})
it('still refuses the CREATE of a paused DRAFT row a creator left published, with the same sentence as before', async () => {
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', ...stillDraft }, { id: 'listing-child', productId: 'child', ...stillDraft, isPublished: true }])
  m.excluded.mockResolvedValue(new Set())
  const facts = await readPublicationFacts('parent', scope)
  expect(facts.issues.filter(i => i.severity === 'error')).toEqual([{ severity: 'error', message: PAUSED }])
})

// D10 (build shape v2, Owner 2026-10-04) — row rules replace the family lock: a row on the channel gets its content while
// paused (content never carries stock or the offer); an ENDED row is skipped with the reason; the family goes on.
describe('D10: paused rows still get content, ended rows are skipped', () => {
  const live = { listingStatus: 'ACTIVE', isPublished: true }
  const rows = (child: Record<string, unknown>, parent: Record<string, unknown> = {}) => {
    m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', ...live, externalListingId: 'LIVE-PARENT', ...parent },
      { id: 'listing-child', productId: 'child', ...live, externalListingId: 'LIVE-CHILD', ...child }])
    m.excluded.mockResolvedValue(new Set())
  }
  it.each([
    ['an operator-paused (stock sync held) LIVE row', { syncPaused: true }],
    ['a LIVE row whose offer is closed (Inactive)', { offerClosedAt: new Date('2026-10-01') }],
    ['a LIVE row deliberately held', { presenceIntent: 'HELD' }],
  ])('%s receives its content: included, no refusal', async (_, lock) => {
    rows(lock)
    if ('offerClosedAt' in lock) m.closed.mockResolvedValue(new Set(['child|IT']))
    const facts = await readPublicationFacts('parent', scope)
    expect(facts.products.map(p => p.id)).toEqual(['parent', 'child'])
    expect(facts.skipped).toEqual([])
    expect(facts.issues.filter(i => i.severity === 'error')).toEqual([])
  })
  it('a closed offer that is NOT on Amazon yet is still skipped: its create would send the offer', async () => {
    rows({ externalListingId: null, listingStatus: 'DRAFT', isPublished: false })
    m.closed.mockResolvedValue(new Set(['child|IT']))
    expect((await readPublicationFacts('parent', scope)).skipped).toEqual([{ productId: 'child', sku: 'CHILD', reason: 'Offer closed — not sent' }])
  })
  it.each([
    ['its status', { listingStatus: 'ENDED' }],
    ['endedAt', { endedAt: new Date('2026-10-01') }],
    ['the ENDED intent', { presenceIntent: 'ENDED' }],
  ])('Amazon: a row ENDED (by %s) is skipped with "relist it first"; the rest of the family is sent', async (_, ended) => {
    rows(ended)
    const facts = await readPublicationFacts('parent', scope)
    expect(facts.products.map(p => p.id)).toEqual(['parent'])
    expect(facts.skipped).toEqual([{ productId: 'child', sku: 'CHILD', reason: 'Ended on the channel. Set Active to relist it first.' }])
    expect(facts.issues).toContainEqual({ productId: 'child', sku: 'CHILD', reason: 'Ended on the channel. Set Active to relist it first.', message: 'Ended on the channel. Set Active to relist it first.', severity: 'warning' })
    expect(facts.issues.filter(i => i.severity === 'error')).toEqual([])
  })
  it('eBay changes a whole listing: an ended item skips every row, and the review says nothing can be sent', async () => {
    rows({ listingStatus: 'ENDED' }, { listingStatus: 'ENDED' })
    const facts = await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })
    expect(facts.products).toEqual([])
    expect(facts.skipped.map(s => s.productId)).toEqual(['parent', 'child'])
    expect(facts.issues.filter(i => i.severity === 'error').map(i => i.message)).toEqual(['Nothing of this family can be sent here: Ended on the channel. Set Active to relist it first.'])
  })
  it('Etsy changes a whole listing too: one ended variation skips every row, and the review says nothing can be sent', async () => {
    rows({ listingStatus: 'ENDED' })
    const facts = await readPublicationFacts('parent', { ...scope, channel: 'ETSY' })
    expect(facts.products).toEqual([])
    expect(facts.skipped).toEqual([{ productId: 'parent', sku: 'PARENT', reason: 'Ended on the channel. Set Active to relist it first.' },
      { productId: 'child', sku: 'CHILD', reason: 'Ended on the channel. Set Active to relist it first.' }])
    expect(facts.issues.filter(i => i.severity === 'error').map(i => i.message)).toEqual(['Nothing of this family can be sent here: Ended on the channel. Set Active to relist it first.'])
  })
  it('a discontinued identity is skipped with the lock\'s own sentence', async () => {
    rows({ presenceIntent: 'DISCONTINUED' })
    expect((await readPublicationFacts('parent', scope)).skipped).toEqual([{ productId: 'child', sku: 'CHILD', reason: 'This listing is discontinued. Sending changes is refused.' }])
  })
})
it('still refuses a paused still-draft that is deliberately held — only the pause is lifted for a draft', async () => {
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', ...stillDraft, presenceIntent: 'HELD' }, { id: 'listing-child', productId: 'child', ...stillDraft }])
  m.excluded.mockResolvedValue(new Set())
  expect((await readPublicationFacts('parent', scope)).issues).toContainEqual(expect.objectContaining({ severity: 'error', message: expect.stringContaining('deliberately held') }))
})

// P1 (`value-verdict.ts`) — the publish review blocks only what the channel itself would reject, with the channel's rule;
// report 2 I-9, report 5 I-2, report 6 §2a: every cell error used to be a block.
describe('the publish verdict per cell', () => {
  const found = (rule: string, message: string) => ({ rule, message })
  const cells = {
    season: { label: 'Season', value: 'Tutte le stagioni', errors: ['Season contains an unaccepted value. Allowed values: Estate · Inverno · Tutte le stagione.'],
      findings: [found('offList', 'Season contains an unaccepted value. Allowed values: Estate · Inverno · Tutte le stagione.')] },
    title: { label: 'Title', value: 'x'.repeat(94), errors: ['Title exceeds 80 characters (94).'], findings: [found('length', 'Title exceeds 80 characters (94).')] },
    brand: { label: 'Brand', value: null, errors: ["Field 'Brand' is required."], findings: [found('nexus', "Field 'Brand' is required.")] },
    condition: { label: 'Condition', value: null, errors: ["Field 'Condition' is required."], findings: [found('required', "Field 'Condition' is required.")] },
    legacy: { label: 'Legacy', value: 'x', errors: ['A sentence with no finding'] },
    // P1 review (7) — the check could not run: blocks.
    theme: { label: 'Theme', value: 'x', errors: ['Category requirement validation is unavailable: timeout'], findings: [found('unchecked', 'Category requirement validation is unavailable: timeout')] },
  }
  const severities = async (channel: string) => {
    m.resolve.mockImplementation(async ({ productIds }: any) => ({ products: productIds.map((productId: string) => ({ productId, sku: productId.toUpperCase(), cells })), missingProductIds: [], catalogue: {} }))
    m.languages.mockResolvedValue(['it'])
    const facts = await readPublicationFacts('parent', { ...scope, channel })
    return Object.fromEntries(facts.issues.filter(i => i.productId === 'parent').map(i => [i.field, i.severity]))
  }
  it('eBay: an off-list value and a Nexus-only requirement warn; over 80 characters, a channel requirement and an unexplained error block', async () => {
    expect(await severities('EBAY')).toEqual({ season: 'warning', title: 'error', brand: 'warning', condition: 'error', legacy: 'error', theme: 'error' })
  })
  it('Amazon: an off-list value blocks (a closed enum); the Nexus-only requirement still warns', async () => {
    expect(await severities('AMAZON')).toMatchObject({ season: 'error', brand: 'warning' })
  })
  it('the message keeps the channel\'s words', async () => {
    m.resolve.mockImplementation(async ({ productIds }: any) => ({ products: productIds.map((productId: string) => ({ productId, sku: productId.toUpperCase(), cells: { title: cells.title } })), missingProductIds: [], catalogue: {} }))
    const facts = await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })
    expect(facts.issues).toContainEqual(expect.objectContaining({ field: 'title', severity: 'error', message: 'Title: Title exceeds 80 characters (94).' }))
  })
})

// P1 (report 5 I-1/I-2/I-3, report 3 I-3.4/I-3.9) — eBay takes one value per listing for an item specific that is not an
// axis, parent first, then the first variation in SKU order. The review judges that value once, on the row it comes
// from. A variation's own different value is not named (Owner, 2026-10-01: the sheet already shows eBay's value).
describe('eBay listing-level item specifics in the publish review', () => {
  const store = (name: string) => ({ kind: 'platformAttributes', path: ['itemSpecifics', name] })
  const fields = [{ fieldKey: 'colore_specifico', sheetKey: 'colore_specifico', label: 'Specific color', channelStore: store('Colore specifico') },
    { fieldKey: 'season', sheetKey: 'season', label: 'Season', channelStore: store('Stagione') }]
  const offList = { rule: 'offList', message: 'Season contains an unaccepted value. Allowed values: Estate.' }
  const cell = (value: unknown, findings: Array<{ rule: string; message: string }> = []) => ({ label: 'x', value, errors: findings.map(f => f.message), findings })
  const run = async (cells: Record<string, Record<string, unknown>>) => {
    m.languages.mockResolvedValue(['it'])
    m.resolve.mockImplementation(async ({ productIds }: any) => ({ products: productIds.map((productId: string) => ({ productId, sku: productId.toUpperCase(), cells: cells[productId] ?? {} })),
      missingProductIds: [], catalogue: { fields } }))
    return (await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })).issues
  }
  it('a variation\'s own value that is not sent neither blocks nor warns (report 5 I-2)', async () => {
    const issues = await run({
      parent: { season: cell('Tutte le stagioni', [offList]) },
      child: { colore_specifico: cell('Giallo'), season: cell('x'.repeat(70), [{ rule: 'length', message: 'Season exceeds 65 characters (70).' }]) },
    })
    // the child's over-length season is not sent (the parent's is): no block for it; the parent's off-list one warns once.
    // Option A (2026-10-19): an item specific's problem is named by the change it blocks (`aspect:<eBay name>`).
    expect(issues.filter(i => i.field === 'aspect:stagione')).toEqual([
      expect.objectContaining({ productId: 'parent', severity: 'warning', message: 'x: Season contains an unaccepted value. Allowed values: Estate.' }),
    ])
    expect(issues.filter(i => /not sent|one value for the whole listing/.test(i.message))).toEqual([])
    // no parent value: the first variation supplies it, and it is judged there
    expect(issues.filter(i => i.field === 'aspect:colore specifico' || i.field === 'colore_specifico')).toEqual([])
  })
  it('a problem on the value eBay receives still blocks, on the row it comes from', async () => {
    const issues = await run({ parent: {}, child: { season: cell('x'.repeat(70), [{ rule: 'length', message: 'Season exceeds 65 characters (70).' }]) } })
    expect(issues.filter(i => i.field === 'aspect:stagione')).toEqual([expect.objectContaining({ productId: 'child', severity: 'error' })])
  })
  it('a stored item specific with no column (Genere): a variation\'s own different value is not named; a value over 65 blocks', async () => {
    const { ebayStoredSpecificIssues } = await import('./studio-publication-plan.js')
    const { ebayAxisIdentities } = await import('./ebay-listing-level.js')
    const rows = [{ productId: 'p', sku: 'VENTRA', isParent: true }, { productId: 'a', sku: 'VENTRA-RED-MEN', isParent: false }, { productId: 'b', sku: 'VENTRA-YELLOW-WOMEN', isParent: false }]
    const listing = (productId: string, itemSpecifics: Record<string, unknown>) => ({ productId, platformAttributes: { itemSpecifics } })
    const issues = ebayStoredSpecificIssues({ parentId: 'p', rows, axes: ebayAxisIdentities(['Colore', 'Taglia']), fields: [],
      listings: [listing('p', { 'Body type': 'x'.repeat(70) }), listing('a', { Genere: 'Uomo', Colore: 'Rosso' }), listing('b', { Genere: 'Donna', Colore: 'Giallo' })] })
    expect(issues).toEqual([
      expect.objectContaining({ productId: 'p', field: 'itemSpecifics.Body type', severity: 'error', message: expect.stringContaining('eBay takes at most 65 characters per value') }),
    ])
  })
})

// P1 review (8) — the sheet names the row eBay's value comes from with the publisher's OWN order: one comparator.
describe('the family order the publisher sends in', () => {
  it('the sheet\'s supplier is the first row readPublicationFacts orders, whatever the SKU case and accents', async () => {
    const { ebayFamilySupplier } = await import('./ebay-listing-level.js')
    const skus = ['FAM-b', 'FAM-B', 'FAM-É', 'FAM-a', 'FAM-10', 'FAM-9']
    m.products.mockResolvedValue([{ id: 'parent', sku: 'FAM', isParent: true }, ...skus.map(sku => ({ id: sku, sku, parentId: 'parent' }))])
    m.listingRead.mockResolvedValue([{ id: 'lp', productId: 'parent' }, ...skus.map(sku => ({ id: `l-${sku}`, productId: sku }))])
    m.excluded.mockResolvedValue(new Set())
    const facts = await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })
    const published = facts.products.map(p => p.sku)
    // Every variation holds a value, the parent none: the supplier must be the first variation the publisher sends.
    const supplier = ebayFamilySupplier([{ productId: 'parent', sku: 'FAM', isParent: true, value: '' }, ...[...skus].reverse().map(sku => ({ productId: sku, sku, isParent: false, value: sku }))])
    expect(supplier?.sku).toBe(published[1])
  })
})

// Audit P4 (2026-10-01) — an eBay family never started at this destination had "no included variants" and could not be
// published, though the send starts draft rows itself. Its variants are included now, and the review says why.
it('P4: an eBay family with no row here yet publishes all its variants, and the review says so', async () => {
  const ebay = { ...scope, channel: 'EBAY', listingId: undefined }
  m.destination.mockResolvedValue({ familyId: 'parent', accountId: 'account-b', aliasKey: '' })
  m.listingRead.mockResolvedValue([])
  m.excluded.mockResolvedValue(new Set())
  const facts = await readPublicationFacts('parent', ebay)
  expect(facts.products.map(p => p.id).sort()).toEqual(['child', 'excluded', 'parent'])
  expect(facts.issues).toContainEqual({ severity: 'warning', message: 'No variant had an eBay row here yet, so all 2 variants are included. Publishing starts their eBay rows.' })
  expect(facts.issues.some(i => i.message === 'No variant is ticked for this place. Tick them on Variants, then check again.')).toBe(false)
  // Only the main row started: still unstarted for its variants.
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent' }])
  expect((await readPublicationFacts('parent', ebay)).products).toHaveLength(3)
})

it('P4 control: a started eBay family, an alias, and Amazon keep the VTR step-0 rule', async () => {
  m.excluded.mockResolvedValue(new Set())
  m.destination.mockResolvedValue({ familyId: 'parent', accountId: 'account-b', aliasKey: '' })
  // One variant has its row: only it is included, as Information shows.
  m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent' }, { id: 'listing-child', productId: 'child' }])
  expect((await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })).products.map(p => p.id)).toEqual(['parent', 'child'])
  // An extra listing (alias) is never started by Publish.
  m.destination.mockResolvedValue({ familyId: 'parent', accountId: 'account-b', aliasKey: 'summer' })
  m.listingRead.mockResolvedValue([])
  const alias = await readPublicationFacts('parent', { ...scope, channel: 'EBAY' })
  expect(alias.products.map(p => p.id)).toEqual(['parent'])
  expect(alias.issues).toContainEqual(expect.objectContaining({ message: 'No variant is ticked for this place. Tick them on Variants, then check again.' }))
  // Amazon: unchanged.
  m.destination.mockResolvedValue({ familyId: 'parent', accountId: 'account-b', aliasKey: '' })
  expect((await readPublicationFacts('parent', scope)).products.map(p => p.id)).toEqual(['parent'])
})

// Follow-up 2026-10-01 (live check, GALE-JACKET + 20 variations) — "Condition: Field 'Condition' is required." was named on
// every variation, though eBay takes ONE Condition for the listing, from its main row. Item-level fields are judged on the
// main row only; what is per variation (price, quantity, axis values…) is still judged per variation.
describe('eBay item-level fields are judged on the main row only', () => {
  const ITEM_LEVEL = [
    { fieldKey: 'conditionId', label: 'Condition', channelStore: { kind: 'platformAttributes', path: ['conditionId'] } },
    { fieldKey: 'fulfillmentPolicyId', label: 'Shipping policy', channelStore: { kind: 'platformAttributes', path: ['fulfillmentPolicyId'] } },
    { fieldKey: 'itemPostalCode', label: 'Item location postal code', channelStore: { kind: 'platformAttributes', path: ['itemPostalCode'] } },
    { fieldKey: 'title', label: 'Title', channelStore: { kind: 'listingColumn', column: 'title' } },
    { fieldKey: 'price', label: 'Listing price', channelStore: { kind: 'listingColumn', column: 'price' } },
  ]
  const required = (label: string) => ({ value: null, label, errors: [`Field '${label}' is required.`] })
  const ebay = { ...scope, channel: 'EBAY', listingId: undefined }
  beforeEach(() => {
    m.destination.mockResolvedValue({ familyId: 'parent', accountId: 'account-b', aliasKey: '' })
    m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent' }, { id: 'listing-child', productId: 'child' }, { id: 'listing-excluded', productId: 'excluded' }])
    m.excluded.mockResolvedValue(new Set())
    m.languages.mockResolvedValue(['it'])
  })
  const resolveWith = (parentCells: Record<string, unknown>) => m.resolve.mockImplementation(async ({ productIds }: any) => ({ missingProductIds: [], catalogue: { fields: ITEM_LEVEL },
    products: productIds.map((productId: string) => ({ productId, sku: productId.toUpperCase(), cells: productId === 'parent' ? parentCells : {
      conditionId: required('Condition'), fulfillmentPolicyId: required('Shipping policy'), itemPostalCode: required('Item location postal code'), title: required('Title'),
      price: required('Listing price'),
    } })) }))

  it('set on the parent only: no problem from the variations\' empty item-level cells; their price is still named', async () => {
    resolveWith({ conditionId: { value: 'NEW', label: 'Condition', errors: [] }, title: { value: 'Giacca', label: 'Title', errors: [] } })
    const facts = await readPublicationFacts('parent', ebay)
    const errors = facts.issues.filter(i => i.severity === 'error')
    expect(errors.filter(i => ['conditionId', 'fulfillmentPolicyId', 'itemPostalCode', 'title'].includes(i.field!))).toEqual([])
    expect(errors.map(i => `${i.sku}:${i.field}`).sort()).toEqual(['CHILD:price', 'EXCLUDED:price'])
  })
  it('the parent lacks Condition: ONE problem, on the parent', async () => {
    resolveWith({ conditionId: required('Condition'), title: { value: 'Giacca', label: 'Title', errors: [] } })
    const facts = await readPublicationFacts('parent', ebay)
    expect(facts.issues.filter(i => i.field === 'conditionId')).toEqual([{ productId: 'parent', sku: 'PARENT', field: 'conditionId', severity: 'error', message: 'Condition: Field \'Condition\' is required.' }])
  })
  it('E1 (Owner decision 7): a LIVE listing whose Condition is empty in Nexus warns, once, that eBay keeps its own; it blocks nothing', async () => {
    m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', externalListingId: '111' }, { id: 'listing-child', productId: 'child', externalListingId: '111' },
      { id: 'listing-excluded', productId: 'excluded', externalListingId: '111' }])
    resolveWith({ conditionId: required('Condition'), title: { value: 'Giacca', label: 'Title', errors: [] } })
    const facts = await readPublicationFacts('parent', ebay)
    expect(facts.issues.filter(i => i.field === 'conditionId')).toEqual([{ productId: 'parent', sku: 'PARENT', field: 'conditionId', severity: 'warning',
      message: 'Condition is empty in Nexus; eBay keeps the listing\'s current condition.' }])
  })
})

// Owner 2026-10-19 — "if I'm deleting a product on the market, it doesn't let me publish because a field is empty". A row
// this Publish sends nothing for here stays in the review (it says why) but none of its fields is judged (`unsentRows`).
describe('a row this Publish sends nothing for is not judged', () => {
  const brand = { value: null, label: 'Brand', errors: ["Field 'Brand' is required."], findings: [{ rule: 'required', message: "Field 'Brand' is required." }] }
  const live = (externalListingId: string) => ({ externalListingId, listingStatus: 'ACTIVE', isPublished: true })
  beforeEach(() => {
    m.languages.mockResolvedValue(['it'])
    m.excluded.mockResolvedValue(new Set())
    m.resolve.mockImplementation(async ({ productIds }: any) => ({ products: productIds.map((productId: string) => ({ productId, sku: productId.toUpperCase(), cells: { brand } })),
      missingProductIds: [], catalogue: {} }))
    m.content.mockReturnValue([{ field: 'description', severity: 'WARNING', message: 'Description: review this text.' }])
  })
  /** The products the review names a problem for. */
  const judged = (facts: { issues: Array<{ productId?: string }> }) => [...new Set(facts.issues.flatMap(i => i.productId ? [i.productId] : []))].sort()

  it('Amazon: a row being deleted (held by the plan) stays in the review, but neither its cells nor its text are judged; the row sent still is', async () => {
    m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', ...live('LIVE-PARENT') }, { id: 'listing-child', productId: 'child', ...live('LIVE-CHILD') }])
    const plain = await readPublicationFacts('parent', scope)
    expect(judged(plain)).toEqual(['child', 'parent'])
    expect(plain.unsent).toEqual(new Set())
    const facts = await readPublicationFacts('parent', scope, { heldProductIds: ['child', 'not-in-this-family'] })
    expect(facts.products.map(p => p.id)).toEqual(['parent', 'child'])
    expect(facts.unsent).toEqual(new Set(['child']))
    expect(judged(facts)).toEqual(['parent'])
    expect(facts.issues).toContainEqual(expect.objectContaining({ productId: 'parent', field: 'brand', severity: 'error' }))
    // The delivery re-reads the facts without the held rows: the revision does not depend on them.
    expect(facts.revision).toBe(plain.revision)
  })

  it('Amazon: a deleted row left Not listed is not judged, with no held rows passed at all', async () => {
    m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', ...live('LIVE-PARENT') },
      { id: 'listing-child', productId: 'child', externalListingId: null, listingStatus: 'DRAFT', isPublished: false }])
    m.snapshots.mockImplementation(async ({ where }: any) => where.reason?.in
      ? [{ channelListingId: 'listing-child', acceptedAt: new Date('2026-10-18T10:00:00Z'), payload: {}, reason: 'delete' }] : [])
    const facts = await readPublicationFacts('parent', scope)
    expect(facts.deletions.has('child')).toBe(true)
    expect(facts.products.map(p => p.id)).toEqual(['parent', 'child'])
    expect(facts.unsent).toEqual(new Set(['child']))
    expect(judged(facts)).toEqual(['parent'])
  })

  it('eBay sends a whole listing: a variation held alone still goes out with it and is judged; a listing held whole is not, and a problem of no row still blocks', async () => {
    const ebay = { ...scope, channel: 'EBAY' }
    m.listingRead.mockResolvedValue([{ id: 'alias-parent', productId: 'parent', ...live('111') }, { id: 'listing-child', productId: 'child', ...live('111') }])
    const one = await readPublicationFacts('parent', ebay, { heldProductIds: ['child'] })
    expect(one.unsent).toEqual(new Set())
    expect(judged(one)).toEqual(['child', 'parent'])
    m.connection.mockResolvedValue({ displayName: 'Store B', authStatus: 'needs_reauth' })
    const whole = await readPublicationFacts('parent', ebay, { heldProductIds: ['parent', 'child'] })
    expect(whole.unsent).toEqual(new Set(['parent', 'child']))
    expect(judged(whole)).toEqual([])
    expect(whole.issues).toContainEqual({ severity: 'error', message: 'Reconnect Store B in Settings → Channels before publishing.' })
  })
})
