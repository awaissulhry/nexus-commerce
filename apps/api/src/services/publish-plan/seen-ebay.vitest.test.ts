import { expect, it } from 'vitest'
import type { StudioPublishReview, StudioPublishValue } from '@nexus/shared/studio-publication'
import { parseEbayItemDocument, parseEbayPublicationItem } from '../channel-drift/ebay-content-compare.js'
import type { EbayPublication } from '../pim/studio-publication-ebay.js'
import { prepareEbayChanges } from '../pim/studio-publication-ebay-changes.js'
import { publicationChangeId } from '../pim/studio-publication-changes.js'
import type { PublicationFacts } from '../pim/studio-publication-plan.js'
import { ebayFullRevision, ebayLiveStock } from '../pim/studio-publication-ebay.js'
import { differences, priceMark, seenReview } from './seen.js'

/**
 * Publish on a day, eBay — the REAL comparison of the studio (`prepareEbayChanges`) on two answers of eBay for one listing: what a week of
 * selling changes there by itself is no change, what a person changes there is one.
 */
const value = (v: unknown): StudioPublishValue => ({ state: 'value', value: v })
interface Week { title?: string; price?: number; left?: number; sold?: number; ends?: string; watch?: number; brand?: string }
const answer = ({ title = 'Old title', price = 20, left = 8, sold = 0, ends = '2027-01-10', watch = 0, brand = 'Nexus' }: Week = {}) => parseEbayPublicationItem(`<GetItemResponse><Timestamp>${ends}T00:00:00Z</Timestamp><Ack>Success</Ack><Item><ItemID>456</ItemID><SKU>PARENT</SKU><Title>${title}</Title><Description><![CDATA[<p>Warm</p>]]></Description>
  <ItemSpecifics><NameValueList><Name>Brand</Name><Value>${brand}</Value></NameValueList></ItemSpecifics><PictureDetails><PictureURL>https://i.ebayimg.com/a.jpg</PictureURL></PictureDetails><PrimaryCategory><CategoryID>10</CategoryID></PrimaryCategory>
  <ListingDetails><StartTime>2026-01-10T00:00:00Z</StartTime><EndTime>${ends}T00:00:00Z</EndTime><ViewItemURL>https://ebay.test/456</ViewItemURL></ListingDetails><WatchCount>${watch}</WatchCount><HitCount>${watch * 9}</HitCount><TimeLeft>P${left}D</TimeLeft>
  <SellingStatus><ListingStatus>Active</ListingStatus><QuantitySold>${sold}</QuantitySold><CurrentPrice>${price}</CurrentPrice></SellingStatus>
  <Variations><Variation><SKU>CHILD</SKU><StartPrice>${price}</StartPrice><Quantity>${left + sold}</Quantity><SellingStatus><QuantitySold>${sold}</QuantitySold></SellingStatus><VariationSpecifics><NameValueList><Name>Colour</Name><Value>Black</Value></NameValueList></VariationSpecifics></Variation></Variations></Item></GetItemResponse>`)
const facts = { scope: { channel: 'EBAY', marketplace: 'IT', accountId: 'account' }, destination: { aliasKey: '' }, parent: { id: 'parent' }, products: [{ id: 'parent', sku: 'PARENT' }, { id: 'child', sku: 'CHILD' }],
  listings: ['parent', 'child'].map(productId => ({ id: `${productId}-l`, productId, externalListingId: '456', channel: 'EBAY', marketplace: 'IT', channelConnectionId: 'account', aliasKey: '' })),
  resolved: [{ products: [{ productId: 'parent', cells: {} }, { productId: 'child', cells: {} }], catalogue: { fields: [] } }] } as unknown as PublicationFacts
/** The review Nexus makes from one answer; its own request carries the stock and the price of that hour. */
async function review(week: Week, own: { title?: string; stock?: number; price?: number } = {}): Promise<StudioPublishReview> {
  const plan = await prepareEbayChanges(facts, { kind: 'ebay', marketplace: 'IT', itemId: '456', liveRevision: 'r', liveContent: answer(week), products: [{ productId: 'parent', sku: 'PARENT' }, { productId: 'child', sku: 'CHILD' }],
    xml: `<ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>456</ItemID><SKU>PARENT</SKU><Title>${own.title ?? 'New title'}</Title><Description><![CDATA[<p>Warm</p>]]></Description><ItemSpecifics><NameValueList><Name>Brand</Name><Value>Nexus</Value></NameValueList></ItemSpecifics>
      <PictureDetails><PictureURL>https://photos.test/a.jpg</PictureURL></PictureDetails><PrimaryCategory><CategoryID>10</CategoryID></PrimaryCategory><ListingDetails><BestOfferAutoAcceptPrice>0</BestOfferAutoAcceptPrice></ListingDetails>
      <Variations><Variation><SKU>CHILD</SKU><StartPrice>${own.price ?? 20}</StartPrice><Quantity>${own.stock ?? 8}</Quantity><VariationSpecifics><NameValueList><Name>Colour</Name><Value>Black</Value></NameValueList></VariationSpecifics></Variation></Variations></Item></ReviseFixedPriceItemRequest>` } as EbayPublication,
    new Map([[publicationChangeId('parent', 'title'), value('Old title')]]))
  return { id: 'r', productId: 'parent', scope: facts.scope, accountLabel: '', aliasLabel: '', mode: 'live', action: 'update', excluded: 0, issues: [], expiresAt: '', changes: plan.changes,
    rows: facts.products.map(product => ({ productId: product.id, sku: product.sku, title: '', existing: true, mode: 'partial' as const })) }
}
const TITLE = [publicationChangeId('parent', 'title')]

it('a week of selling: another stock, another price, another end of the listing, more watchers — the plan is as it was', async () => {
  const seen = await review({})
  expect(seen.changes!.find(change => change.id === TITLE[0])).toMatchObject({ status: 'SEND', selectable: true })
  const week = { ends: '2027-02-10', left: 2, sold: 6, price: 18, watch: 4 }, later = await review(week, { stock: 2, price: 18 })
  // What eBay answers did change, or this test shows nothing.
  expect(answer(week)).not.toEqual(answer())
  expect(differences('eBay · IT', seenReview(seen), TITLE, later)).toEqual([])
})
it('a person changed the title or the brand on eBay, or the title in Nexus: each is named', async () => {
  const seen = seenReview(await review({}))
  expect(differences('eBay · IT', seen, TITLE, await review({ title: 'Changed there' }))).toEqual([{ kind: 'changed', text: expect.stringContaining('it was Old title, it is Changed there now') }])
  expect(differences('eBay · IT', seen, TITLE, await review({ brand: 'Other' }))).toEqual([{ kind: 'changed', text: expect.stringContaining('Brand of PARENT is not the same on the channel') }])
  expect(differences('eBay · IT', seen, TITLE, await review({}, { title: 'Newest title' }))).toEqual([{ kind: 'changed', text: expect.stringContaining('was changed in Nexus') }])
})
it('a Full update sends the price of every variation, and no line of the review shows it: another price in Nexus asks, another stock does not', async () => {
  const raw = (sold: number) => `<GetItemResponse><Ack>Success</Ack><Item><ItemID>456</ItemID><SKU>PARENT</SKU><Title>Old title</Title><PrimaryCategory><CategoryID>10</CategoryID></PrimaryCategory><SellingStatus><ListingStatus>Active</ListingStatus></SellingStatus>
    <Variations><Variation><SKU>CHILD</SKU><StartPrice>20</StartPrice><Quantity>8</Quantity><VariationSpecifics><NameValueList><Name>Colour</Name><Value>Black</Value></NameValueList></VariationSpecifics><SellingStatus><QuantitySold>${sold}</QuantitySold></SellingStatus></Variation>
    <VariationSpecificsSet><NameValueList><Name>Colour</Name><Value>Black</Value></NameValueList></VariationSpecificsSet></Variations></Item></GetItemResponse>`
  const full = async (price: number, sold = 0) => {
    const shared = { sku: 'PARENT', title: 'New title', description: '<p>Warm</p>', categoryId: '10', conditionId: '1000', country: 'IT', currency: 'EUR', itemSpecifics: { Brand: 'Nexus' }, variationSpecificNames: ['Colour'], pictureUrls: ['https://photos.test/a.jpg'],
      variations: [{ sku: 'CHILD', price, quantity: 5, specifics: { Colour: 'Black' } }] }
    const revision = ebayFullRevision({ shared: shared as never, settings: {}, itemId: '456', single: false, live: parseEbayPublicationItem(raw(sold)), stock: ebayLiveStock(parseEbayItemDocument(raw(sold))) })
    expect(revision.blockers).toEqual([]); expect(revision.xml).toContain(`<StartPrice>${price}</StartPrice>`)
    const plan = await prepareEbayChanges(facts, { kind: 'ebay', marketplace: 'IT', itemId: '456', liveRevision: 'r', liveContent: parseEbayPublicationItem(raw(sold)), products: [{ productId: 'parent', sku: 'PARENT' }, { productId: 'child', sku: 'CHILD' }], xml: revision.xml, full: revision } as EbayPublication, new Map(), { full: true })
    const review: StudioPublishReview = { id: 'r', productId: 'parent', scope: facts.scope, accountLabel: '', aliasLabel: '', mode: 'live', action: 'update', excluded: 0, issues: [], expiresAt: '', changes: plan.changes, removals: plan.removals, rows: [] }
    return { review, mark: priceMark(JSON.parse(JSON.stringify(plan))), ticks: plan.changes.filter(change => change.selectedByDefault).map(change => change.id) }
  }
  const was = await full(20), seen = seenReview(was.review, was.mark), sold = await full(20, 3), dear = await full(24)
  expect(was.mark).toEqual(expect.any(String))
  expect(differences('eBay · IT', seen, was.ticks, sold.review, sold.mark)).toEqual([])
  // The lines alone do not know it: without the mark this price would go out unseen.
  expect(differences('eBay · IT', { ...seen, whole: null }, was.ticks, dear.review, null)).toEqual([])
  expect(differences('eBay · IT', seen, was.ticks, dear.review, dear.mark)).toEqual([{ kind: 'changed', text: 'eBay · IT: a price that goes with it was changed since.' }])
})
