import { amazonCredsConfigured } from '../../lib/amazon-sp-client.js'
import { getAmazonSellerId } from '../../lib/amazon-sp-client.js'
import { amazonSpClient, getAmazonSpClient } from '../../lib/amazon-sp-client.js'
import { sendWithRateRetry } from "../sp-api-rate-retry.js";
import { SellingPartner } from "amazon-sp-api";
import { parse } from "csv-parse/sync";
// P5.1 — Orders v0 is removed 2027-03-27. `amazon-orders-2026.ts` speaks both
// vocabularies so nothing downstream of this file has to.
import {
  AMAZON_ORDERS_2026_VERSION,
  ORDERS_2026_INCLUDED_DATA,
  amazonOrders2026Enabled,
  rememberOrderItems,
  takeOrderItems,
  toV0Order,
  toV0OrderItems,
  toV0Page,
  orderOf,
  type GetOrderResponse2026,
  type SearchOrdersResponse2026,
} from './amazon-orders-2026.js'

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

/** Maps 2-letter marketplace code to Amazon marketplace ID string. */
export const AMAZON_MARKETPLACE_CODE_TO_ID: Record<string, string> = {
  IT: 'APJ6JRA9NG5V4',
  DE: 'A1PA6795UKMFR9',
  FR: 'A13V1IB3VIYZZH',
  ES: 'A1RKKUPIHCS9HS',
  UK: 'A1F83G8C2ARO7P',
  NL: 'A1805IZSGTT6HS',
  SE: 'A2NODRKZP88ZB9',
  PL: 'A1C3SOZRARQ6R3',
  US: 'ATVPDKIKX0DER',
}

/** Active EU marketplaces for Xavia — used for "run all" reconciliation. */
export const XAVIA_ACTIVE_MARKETPLACES = ['IT', 'DE', 'FR', 'ES', 'UK']

const MARKETPLACE_CURRENCY: Record<string, string> = {
  APJ6JRA9NG5V4: "EUR", // Italy
  A1PA6795UKMFR9: "EUR", // Germany
  A13V1IB3VIYZZH: "EUR", // France
  A1RKKUPIHCS9HS: "EUR", // Spain
  A1F83G8C2ARO7P: "GBP", // United Kingdom
  ATVPDKIKX0DER: "USD",  // United States
  A2EUQ1WTGCTBG2: "CAD", // Canada
  A1AM78C64UM0Y8: "MXN", // Mexico
};

function getCurrencyForMarketplace(marketplaceId: string): string {
  return MARKETPLACE_CURRENCY[marketplaceId] ?? "EUR";
}

/* ------------------------------------------------------------------ */
/*  Public types                                                       */
/* ------------------------------------------------------------------ */

/** Lightweight catalog row returned by the merchant listings report. */
export interface CatalogItem {
  sku: string;
  asin: string;
  /** Parent ASIN if this is a variation child; null for standalone products. */
  parentAsin: string | null;
  /** Variation theme extracted from the report (e.g. "SizeColor"); null if not present. */
  variationTheme: string | null;
  price: number;
  quantity: number;
  title: string;
  status: string;
  /** Raw GET_MERCHANT_LISTINGS_ALL_DATA fulfillment-channel: 'DEFAULT' (MFN/FBM)
   *  or 'AMAZON_*' (AFN/FBA); null when the column is absent. Drives FBA→FBM
   *  drift detection (fba-drift-detector.job). */
  fulfillmentChannel?: string | null;
}

/** Image mapped to our Prisma ProductImage shape. */
export interface ProductImageData {
  url: string;
  alt: string | null;
  type: "MAIN" | "ALT" | "LIFESTYLE";
}

/** Order returned from SP-API getOrders. Field names match Amazon's PascalCase wire format. */
export interface AmazonOrderRaw {
  AmazonOrderId: string
  PurchaseDate: string
  LastUpdateDate?: string
  OrderStatus: string
  FulfillmentChannel?: 'AFN' | 'MFN' | string
  SalesChannel?: string
  OrderTotal?: { CurrencyCode: string; Amount: string }
  NumberOfItemsShipped?: number
  NumberOfItemsUnshipped?: number
  MarketplaceId?: string
  ShipmentServiceLevelCategory?: string
  BuyerInfo?: {
    BuyerEmail?: string
    BuyerName?: string
  }
  ShippingAddress?: {
    Name?: string
    AddressLine1?: string
    AddressLine2?: string
    AddressLine3?: string
    City?: string
    County?: string
    StateOrRegion?: string
    PostalCode?: string
    CountryCode?: string
    Phone?: string
  }
  EarliestShipDate?: string
  LatestShipDate?: string
  EarliestDeliveryDate?: string
  LatestDeliveryDate?: string
  IsBusinessOrder?: boolean
  IsPrime?: boolean
}

/** Order item returned from SP-API getOrderItems. */
export interface AmazonOrderItemRaw {
  ASIN: string
  SellerSKU?: string
  OrderItemId: string
  Title?: string
  QuantityOrdered: number
  QuantityShipped?: number
  ItemPrice?: { CurrencyCode: string; Amount: string }
  ShippingPrice?: { CurrencyCode: string; Amount: string }
  ItemTax?: { CurrencyCode: string; Amount: string }
  ShippingTax?: { CurrencyCode: string; Amount: string }
  PromotionDiscount?: { CurrencyCode: string; Amount: string }
  /** The buyer pressed Cancel on Amazon: the seller has to say yes (v0 `BuyerRequestedCancel`). Stored with the line as Amazon sent it. */
  BuyerRequestedCancel?: { IsBuyerRequestedCancel?: string | boolean; BuyerCancelReason?: string }
}

/** Single FBA inventory row mapped from getInventorySummaries.
 *  All quantity buckets are summed across conditions for the same SKU
 *  in `fetchFBAInventory` (most sellers run "New" only; if not, we
 *  prefer "more stock" over "lose stock"). */
export interface FBAInventoryRow {
  sku: string                  // sellerSKU (the merchant's SKU, our join key)
  asin: string | null
  fnsku: string | null
  fulfillableQuantity: number  // what Amazon will actually ship today
  inboundQuantity: number      // working + shipped + receiving (in-flight to FC)
  /** Step 4 — Amazon's three inbound buckets, kept apart (their sum is `inboundQuantity`). The sweep stores them as
   *  the SKU's INBOUND `FbaInventoryDetail` row (the Matrix "Inbound +N"); none of them is ever FBA stock. */
  inboundWorkingQuantity: number    // in a shipment plan Amazon has not seen leave yet
  inboundShippedQuantity: number    // on the way to the fulfilment centre
  inboundReceivingQuantity: number  // arrived, being received
  reservedQuantity: number     // pending orders + transshipment + FC processing
  unfulfillableQuantity: number
  totalQuantity: number        // sum of all buckets — equals SP-API field
  lastUpdatedTime: string | null
}

/** Charge/fee component from financial events. */
// DA-RT.18 — Amazon's SP-API listFinancialEvents response uses
// `CurrencyAmount: number` in the newer schema versions; older
// surfaces returned `Amount: string`. Support both — the parser
// helpers prefer CurrencyAmount when present, fall back to Amount.
export interface AmazonMoneyType { Amount?: string; CurrencyAmount?: number; CurrencyCode: string }
export interface AmazonChargeComponent { ChargeType: string; ChargeAmount: AmazonMoneyType }
export interface AmazonFeeComponent { FeeType: string; FeeAmount: AmazonMoneyType }
export interface AmazonPromotionComponent {
  PromotionType: string
  PromotionAmount: AmazonMoneyType
}
export interface AmazonShipmentItem {
  SellerSKU?: string
  ASIN?: string
  QuantityShipped?: number
  ItemChargeList?: AmazonChargeComponent[]
  ItemFeeList?: AmazonFeeComponent[]
  // DA-RT.19 — promotions (buyer discounts, Amazon-funded coupons)
  // come back with negative PromotionAmount values and reduce the
  // gross-with-tax total Amazon charged the buyer. Skipping them
  // makes FinancialTransaction.amount overshoot Order.totalPrice
  // by the promotion amount per affected order.
  PromotionList?: AmazonPromotionComponent[]
  ShipmentItemId?: string
}
export interface AmazonOrderFinancialEvent {
  AmazonOrderId?: string
  PostedDate?: string
  ShipmentItemList?: AmazonShipmentItem[]
  OrderChargeList?: AmazonChargeComponent[]
  OrderFeeList?: AmazonFeeComponent[]
}
export interface AmazonRefundEvent {
  AmazonOrderId?: string
  PostedDate?: string
  SellerOrderId?: string
  ShipmentItemAdjustmentList?: Array<{
    ShipmentItemId?: string
    SellerSKU?: string
    ItemChargeAdjustmentList?: AmazonChargeComponent[]
    ItemFeeAdjustmentList?: AmazonFeeComponent[]
  }>
}
export interface AmazonServiceFeeEvent {
  AmazonOrderId?: string
  Reason?: string
  StoreName?: string
  FeeList?: AmazonFeeComponent[]
}
export interface FinancialEventsPayload {
  orderEvents: AmazonOrderFinancialEvent[]
  refundEvents: AmazonRefundEvent[]
  serviceFeeEvents: AmazonServiceFeeEvent[]
}

/** Options accepted by `fetchOrders`. Mutually-exclusive cursors:
 *  - `since`: fetch orders with `LastUpdatedAfter >= since` (incremental polling)
 *  - `daysBack`: fetch `CreatedAfter >= now - daysBack days` (initial backfill)
 *  Pass exactly one. */
export interface FetchOrdersOptions {
  since?: Date
  daysBack?: number
  // Explicit date-range mode — use with `to`. When both `from` and `to` are
  // set, SP-API is called with `CreatedAfter=from` + `CreatedBefore=to`,
  // overriding `since` / `daysBack`. Drives the historical backfill runner.
  from?: Date
  to?: Date
  limit?: number          // hard cap on total orders returned (default 1000)
  marketplaceId?: string  // defaults to env AMAZON_MARKETPLACE_ID
  // MS.1 — pass multiple to fetch orders across markets in one SP-API
  // call. Wins precedence over `marketplaceId` when set. Each returned
  // order carries its own MarketplaceId for mapping back to country code.
  marketplaceIds?: string[]
  /** CX A0 — read through this Amazon account (the one the caller stamps on each order). */
  accountId?: string
}

/** Rich product details aligned with the Prisma Product schema. */
export interface ProductDetails {
  sku: string;
  asin: string;
  title: string;
  brand: string | null;
  manufacturer: string | null;
  bulletPoints: string[];
  description: string | null;
  upc: string | null;
  ean: string | null;
  weightValue: number | null;
  weightUnit: string | null;
  dimLength: number | null;
  dimWidth: number | null;
  dimHeight: number | null;
  dimUnit: string | null;
  images: ProductImageData[];
  keywords: string[];
  price: number | null;
  quantity: number | null;
  /** Raw Amazon attributes blob — every key/value pair returned by
   *  getListingsItem. Stored verbatim in Product.categoryAttributes
   *  so no data is ever discarded. Values are always arrays of
   *  { value, language_tag?, marketplace_id? } objects per SP-API. */
  rawAttributes: Record<string, unknown>;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/** Safely extract a deeply-nested Amazon error message for logging. */
function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const nested = (error as any)?.body?.errors ?? (error as any)?.errors;
    if (Array.isArray(nested) && nested.length > 0) {
      return nested
        .map(
          (e: any) =>
            `[${e.code ?? "UNKNOWN"}] ${e.message ?? JSON.stringify(e)}`
        )
        .join(" | ");
    }
    return error.message;
  }
  return String(error);
}

/** Pause execution for `ms` milliseconds. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------------------------------------------ */
/*  Service                                                            */
/* ------------------------------------------------------------------ */

export class AmazonService {
  constructor() {
    // Constructor does nothing — validation is deferred to getClient()
  }

  /**
   * Obtain a client pinned to the managed connection; each request rechecks access.
   */
  private async getClient(accountId?: string): Promise<SellingPartner> { return amazonSpClient(accountId) }

  /**
   * Check whether an unambiguous, usable Amazon account is configured.
   */
  async isConfigured(): Promise<boolean> { return amazonCredsConfigured() }

  /* ────────────────────────────────────────────────────────────── */
  /*  fetchActiveCatalog                                            */
  /* ────────────────────────────────────────────────────────────── */

  /**
   * Requests the GET_MERCHANT_LISTINGS_ALL_DATA report from Amazon,
   * waits for it to finish, downloads the TSV document, and parses
   * it into an array of {@link CatalogItem} objects.
   */
  // MCP full control I7 — `accountId` reads THIS account's report (the identity sweep reads every account); omitted, the
  // primary account as before.
  async fetchActiveCatalog(marketplaceId?: string, accountId?: string): Promise<CatalogItem[]> {
    const mpId = marketplaceId ?? process.env.AMAZON_MARKETPLACE_ID ?? "APJ6JRA9NG5V4"
    try {
      console.log(`[Amazon] Requesting GET_MERCHANT_LISTINGS_ALL_DATA report for ${mpId}…`);

      const sp = await this.getClient(accountId);

      // Step 1 — Create the report
      // A gateway "Not sent yet … Retry later." (the account's createReport bucket is shared with every
      // other report pull) is sent again after the wait it names instead of failing the catalog read.
      const createRes: any = await sendWithRateRetry(() => sp.callAPI({
        operation: "createReport",
        endpoint: "reports",
        body: {
          reportType: "GET_MERCHANT_LISTINGS_ALL_DATA",
          marketplaceIds: [mpId],
        },
      }));

      const reportId: string = createRes.reportId;
      console.log(`[Amazon] Report created: ${reportId}`);

      // Step 2 — Poll until the report is DONE
      let reportDocumentId: string | null = null;
      const maxAttempts = 30; // ~5 minutes at 10 s intervals

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        await sleep(10_000); // 10 seconds between polls

        const statusRes: any = await sp.callAPI({
          operation: "getReport",
          endpoint: "reports",
          path: { reportId },
        });

        const status: string = statusRes.processingStatus;
        console.log(
          `[Amazon] Report ${reportId} status: ${status} (attempt ${attempt}/${maxAttempts})`
        );

        if (status === "DONE") {
          reportDocumentId = statusRes.reportDocumentId ?? null;
          break;
        }

        if (status === "CANCELLED" || status === "FATAL") {
          throw new Error(
            `Report ${reportId} ended with status ${status}`
          );
        }
      }

      if (!reportDocumentId) {
        throw new Error(
          `Report ${reportId} did not complete within ${maxAttempts} polling attempts`
        );
      }

      // Step 3 — Download & decompress the report document
      const docRes: any = await sp.callAPI({
        operation: "getReportDocument",
        endpoint: "reports",
        path: { reportDocumentId },
      });

      // amazon-sp-api automatically downloads + decompresses the document
      // and returns the content as a string when using `download`
      const reportContent: string =
        typeof docRes === "string"
          ? docRes
          : await (sp as any).download(docRes);

      console.log(
        `[Amazon] Report document downloaded (${reportContent.length} chars)`
      );

      // Step 4 — Parse the TSV
      const records: Record<string, string>[] = parse(reportContent, {
        columns: true,
        delimiter: "\t",
        skip_empty_lines: true,
        relax_column_count: true,
        // Amazon flat-file TSV fields are NOT quote-wrapped — a literal " in a
        // product description must be treated as data, not a CSV quote. Without
        // this, ES (and any market with a " in item-description) throws
        // "Invalid Opening Quote" and the whole report pull fails.
        quote: false,
      });

      // Log all column names from the first row so we can see what Amazon sends
      if (records.length > 0) {
        console.log(
          "[Amazon] Report columns:",
          Object.keys(records[0]).join(" | ")
        );
      }

      // Amazon uses different column name variants across marketplaces/report versions
      const PARENT_ASIN_COLS = [
        "parent-asin",
        "parent_asin",
        "Parent ASIN",
        "parentasin",
        "parent-asin1",
      ];
      const VARIATION_THEME_COLS = [
        "variation-theme",
        "variation_theme",
        "Variation Theme",
        "variationtheme",
      ];
      const FULFILLMENT_CHANNEL_COLS = [
        "fulfillment-channel",
        "fulfillment_channel",
        "Fulfillment Channel",
        "fulfilment-channel",
      ];

      const findCol = (
        row: Record<string, string>,
        candidates: string[]
      ): string | null => {
        for (const col of candidates) {
          const val = row[col];
          if (val && val.trim() !== "") return val.trim();
        }
        return null;
      };

      const items: CatalogItem[] = records
        .filter((row) => row["seller-sku"] && row["asin1"])
        .map((row) => {
          const rawParentAsin = findCol(row, PARENT_ASIN_COLS);
          // Ignore parent-asin if it equals the child's own ASIN (some reports do this)
          const parentAsin =
            rawParentAsin && rawParentAsin !== row["asin1"]
              ? rawParentAsin
              : null;
          return {
            sku: row["seller-sku"],
            asin: row["asin1"],
            parentAsin,
            variationTheme: findCol(row, VARIATION_THEME_COLS),
            price: parseFloat(row["price"] ?? "0") || 0,
            quantity: parseInt(row["quantity"] ?? "0", 10) || 0,
            title: row["item-name"] ?? "",
            status: row["status"] ?? "Unknown",
            fulfillmentChannel: findCol(row, FULFILLMENT_CHANNEL_COLS),
          };
        });

      const parentCount = items.filter((i) => i.parentAsin).length;
      console.log(
        `[Amazon] Parsed ${items.length} active listing(s) from report. ` +
          `${parentCount} have a parent ASIN (variation children).`
      );

      return items;
    } catch (error) {
      console.error(
        "[Amazon] fetchActiveCatalog failed:",
        extractErrorMessage(error)
      );
      if ((error as any)?.body) {
        console.error(
          "[Amazon] Full error body:",
          JSON.stringify((error as any).body, null, 2)
        );
      }
      throw error;
    }
  }

  /* ────────────────────────────────────────────────────────────── */
  /*  fetchProductDetails                                           */
  /* ────────────────────────────────────────────────────────────── */

  /**
   * Fetches rich product data for a single SKU using the Listings
   * Items API and the Catalog Items API, then maps the result to
   * our Prisma-aligned {@link ProductDetails} shape.
   */
  async fetchProductDetails(sku: string, marketplaceId?: string): Promise<ProductDetails> {
    const sellerId =
      (await getAmazonSellerId());
    const mpId = marketplaceId ?? process.env.AMAZON_MARKETPLACE_ID ?? "APJ6JRA9NG5V4";

    let title: string = "";
    let brand: string | null = null;
    let manufacturer: string | null = null;
    let bulletPoints: string[] = [];
    let description: string | null = null;
    let upc: string | null = null;
    let ean: string | null = null;
    let weightValue: number | null = null;
    let weightUnit: string | null = null;
    let dimLength: number | null = null;
    let dimWidth: number | null = null;
    let dimHeight: number | null = null;
    let dimUnit: string | null = null;
    let images: ProductImageData[] = [];
    let keywords: string[] = [];
    let price: number | null = null;
    let quantity: number | null = null;
    let asin: string = "";
    let rawAttributes: Record<string, unknown> = {};

    const sp = await this.getClient();

    /* ── Listings Items API ─────────────────────────────────── */
    try {
      console.log(`[Amazon] Fetching listings item for SKU "${sku}"…`);

      const listingRes: any = await sp.callAPI({
        operation: "getListingsItem",
        endpoint: "listingsItems",
        path: {
          sellerId,
          sku,
        },
        query: {
          marketplaceIds: [mpId],
          includedData: [
            "summaries",
            "attributes",
            "issues",
            "offers",
            "identifiers",
            "images",
          ],
        },
      });

      asin = listingRes?.asin ?? "";

      // ── Summaries ──
      const summaries = listingRes?.summaries;
      if (Array.isArray(summaries) && summaries.length > 0) {
        const summary = summaries[0];
        title = summary?.itemName ?? "";
        brand = summary?.brand ?? null;
      }

      // ── Raw attributes — store the full blob for categoryAttributes ──
      rawAttributes = listingRes?.attributes ?? {};

      // ── Attributes (bullet points, description, manufacturer) ──
      const attrs = listingRes?.attributes;
      if (attrs) {
        // Bullet points
        const bullets = attrs.bullet_point;
        if (Array.isArray(bullets)) {
          bulletPoints = bullets
            .map((b: any) => b?.value ?? "")
            .filter(Boolean);
        }

        // Description
        const descArr = attrs.product_description;
        if (Array.isArray(descArr) && descArr.length > 0) {
          description = descArr[0]?.value ?? null;
        }

        // Manufacturer
        const mfgArr = attrs.manufacturer;
        if (Array.isArray(mfgArr) && mfgArr.length > 0) {
          manufacturer = mfgArr[0]?.value ?? null;
        }

        // Brand fallback
        if (!brand) {
          const brandArr = attrs.brand;
          if (Array.isArray(brandArr) && brandArr.length > 0) {
            brand = brandArr[0]?.value ?? null;
          }
        }

        // Keywords
        const kwArr = attrs.generic_keyword ?? attrs.search_terms;
        if (Array.isArray(kwArr)) {
          keywords = kwArr
            .map((k: any) => k?.value ?? "")
            .filter(Boolean);
        }

        // Weight
        const weightArr = attrs.item_package_weight ?? attrs.item_weight;
        if (Array.isArray(weightArr) && weightArr.length > 0) {
          const w = weightArr[0];
          weightValue = parseFloat(w?.value ?? "0") || null;
          weightUnit = w?.unit ?? null;
        }

        // Dimensions
        const dimArr = attrs.item_package_dimensions ?? attrs.item_dimensions;
        if (dimArr) {
          const extractDim = (key: string): number | null => {
            const val = (dimArr as any)[key];
            if (Array.isArray(val) && val.length > 0) {
              return parseFloat(val[0]?.value ?? "0") || null;
            }
            if (val?.value) return parseFloat(val.value) || null;
            return null;
          };

          dimLength =
            extractDim("length") ??
            (Array.isArray(dimArr) && dimArr[0]?.length?.value
              ? parseFloat(dimArr[0].length.value)
              : null);
          dimWidth =
            extractDim("width") ??
            (Array.isArray(dimArr) && dimArr[0]?.width?.value
              ? parseFloat(dimArr[0].width.value)
              : null);
          dimHeight =
            extractDim("height") ??
            (Array.isArray(dimArr) && dimArr[0]?.height?.value
              ? parseFloat(dimArr[0].height.value)
              : null);
          dimUnit =
            (Array.isArray(dimArr) && dimArr[0]?.length?.unit) ??
            (dimArr as any)?.unit ??
            null;
        }
      }

      // ── Identifiers ──
      const identifiers = listingRes?.identifiers;
      if (Array.isArray(identifiers)) {
        for (const group of identifiers) {
          const ids = group?.identifiers ?? [];
          for (const id of ids) {
            const idType: string = id?.identifierType ?? "";
            const idVal: string = id?.identifier ?? "";
            if (idType === "UPC" && idVal) upc = idVal;
            if (idType === "EAN" && idVal) ean = idVal;
          }
        }
      }

      // ── Images ──
      const imgData = listingRes?.images;
      if (Array.isArray(imgData)) {
        images = imgData.map((img: any, idx: number) => ({
          url: img?.link ?? img?.url ?? "",
          alt: img?.variant ?? null,
          type: (idx === 0 ? "MAIN" : "ALT") as "MAIN" | "ALT" | "LIFESTYLE",
        }));
      }

      // ── Offers (price & quantity) ──
      const offers = listingRes?.offers;
      if (Array.isArray(offers) && offers.length > 0) {
        const offer = offers[0];
        price =
          parseFloat(offer?.buyingPrice?.listingPrice?.amount ?? "0") || null;
        quantity = parseInt(offer?.quantity ?? "0", 10) || null;
      }

      console.log(
        `[Amazon] Listings item fetched for SKU "${sku}" (ASIN: ${asin})`
      );
    } catch (error) {
      console.error(
        `[Amazon] getListingsItem failed for SKU "${sku}":`,
        extractErrorMessage(error)
      );
      if ((error as any)?.body) {
        console.error(
          "[Amazon] Full error body:",
          JSON.stringify((error as any).body, null, 2)
        );
      }
    }

    /* ── Catalog Items API (fallback / enrichment) ──────────── */
    if (asin) {
      try {
        console.log(
          `[Amazon] Enriching via Catalog Items API for ASIN "${asin}"…`
        );

        const catalogRes: any = await (sp as any).callAPI({
          operation: "getCatalogItem",
          endpoint: "catalogItems",
          version: "2022-04-01",
          path: { asin },
          query: {
            marketplaceIds: [mpId],
            includedData: [
              "summaries",
              "attributes",
              "dimensions",
              "identifiers",
              "images",
            ],
          },
        });

        // ── Summaries fallback ──
        const catSummaries = catalogRes?.summaries;
        if (Array.isArray(catSummaries) && catSummaries.length > 0) {
          const s: any = catSummaries[0];
          if (!title) title = s?.itemName ?? "";
          if (!brand) brand = s?.brand ?? null;
          if (!manufacturer) manufacturer = s?.manufacturer ?? null;
        }

        // ── Images fallback ──
        if (images.length === 0) {
          const catImages = catalogRes?.images;
          if (Array.isArray(catImages) && catImages.length > 0) {
            const imgSet = catImages[0]?.images ?? catImages;
            if (Array.isArray(imgSet)) {
              images = imgSet.map((img: any, idx: number) => ({
                url: img?.link ?? img?.url ?? "",
                alt: img?.variant ?? null,
                type: (idx === 0 ? "MAIN" : "ALT") as
                  | "MAIN"
                  | "ALT"
                  | "LIFESTYLE",
              }));
            }
          }
        }

        // ── Dimensions fallback ──
        if (dimLength === null) {
          const catDims = catalogRes?.dimensions;
          if (Array.isArray(catDims) && catDims.length > 0) {
            const d: any = catDims[0]?.package ?? catDims[0]?.item;
            if (d) {
              dimLength = parseFloat(d?.length?.value ?? "0") || null;
              dimWidth = parseFloat(d?.width?.value ?? "0") || null;
              dimHeight = parseFloat(d?.height?.value ?? "0") || null;
              dimUnit = d?.length?.unit ?? null;
            }
          }
        }

        // ── Weight fallback ──
        if (weightValue === null) {
          const catDims = catalogRes?.dimensions;
          if (Array.isArray(catDims) && catDims.length > 0) {
            const w: any =
              catDims[0]?.package?.weight ?? catDims[0]?.item?.weight;
            if (w) {
              weightValue = parseFloat(w?.value ?? "0") || null;
              weightUnit = w?.unit ?? null;
            }
          }
        }

        // ── Identifiers fallback ──
        if (!upc || !ean) {
          const catIds = catalogRes?.identifiers;
          if (Array.isArray(catIds)) {
            for (const group of catIds) {
              const ids = group?.identifiers ?? [];
              for (const id of ids) {
                const idType: string = id?.identifierType ?? "";
                const idVal: string = id?.identifier ?? "";
                if (idType === "UPC" && idVal && !upc) upc = idVal;
                if (idType === "EAN" && idVal && !ean) ean = idVal;
              }
            }
          }
        }

        console.log(
          `[Amazon] Catalog enrichment complete for ASIN "${asin}".`
        );
      } catch (error) {
        console.error(
          `[Amazon] getCatalogItem failed for ASIN "${asin}":`,
          extractErrorMessage(error)
        );
        if ((error as any)?.body) {
          console.error(
            "[Amazon] Full error body:",
            JSON.stringify((error as any).body, null, 2)
          );
        }
        // Non-fatal — we still have data from the Listings API
      }
    }

    return {
      sku,
      asin,
      title,
      brand,
      manufacturer,
      bulletPoints,
      description,
      upc,
      ean,
      weightValue,
      weightUnit,
      dimLength,
      dimWidth,
      dimHeight,
      dimUnit,
      images,
      keywords,
      price,
      quantity,
      rawAttributes,
    };
  }

  /**
   * Update the price of a variant on Amazon
   * @param asin The ASIN of the variant to update
   * @param newPrice The new price to set
   */
  async updateVariantPrice(asin: string, newPrice: number): Promise<void> {
    const marketplaceId =
      process.env.AMAZON_MARKETPLACE_ID ?? "APJ6JRA9NG5V4";
    const currency = getCurrencyForMarketplace(marketplaceId);

    try {
      console.log(
        `[AmazonService] Updating price for ASIN ${asin} to ${newPrice.toFixed(2)} ${currency}…`
      );

      const sp = await this.getClient();

      const response = await sp.callAPI({
        operation: "updatePricing",
        endpoint: "productPricing",
        body: {
          pricelist: [
            {
              asin,
              standardPrice: {
                currency,
                amount: newPrice.toFixed(2),
              },
            },
          ],
        },
      });

      if (response.errors && response.errors.length > 0) {
        throw new Error(
          `Failed to update Amazon price: ${response.errors[0].message}`
        );
      }

      console.log(
        `[AmazonService] ✓ Updated price for ASIN ${asin} to ${newPrice.toFixed(2)} ${currency}`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        `[AmazonService] ✗ Failed to update variant price for ${asin}:`,
        message
      );
      throw error;
    }
  }

  /* ────────────────────────────────────────────────────────────── */
  /*  fetchOrders                                                   */
  /* ────────────────────────────────────────────────────────────── */

  /**
   * Fetch orders from SP-API Orders v0.
   *
   * Supports two cursor modes (mutually exclusive):
   *   - `options.since`     → incremental poll (uses `LastUpdatedAfter`)
   *   - `options.daysBack`  → initial backfill (uses `CreatedAfter`)
   *
   * Pagination is handled internally via `NextToken` until either:
   *   - Amazon returns no NextToken, or
   *   - the running total reaches `options.limit` (default 1000).
   *
   * Amazon's getOrders enforces a 60-second minimum cursor — passing
   * `since` < 60s ago raises InvalidInput. The caller should clamp.
   *
   * Returns raw payloads; mapping to the Phase-26 `Order` schema lives
   * in `amazon-orders.service.ts`.
   */
  async fetchOrders(options: FetchOrdersOptions = {}): Promise<AmazonOrderRaw[]> {
    const sp = await this.getClient(options.accountId)
    // MS.1 — multi-market support. `marketplaceIds` wins over single.
    const marketplaceIds: string[] = (() => {
      if (options.marketplaceIds && options.marketplaceIds.length > 0) return options.marketplaceIds
      const single =
        options.marketplaceId ??
        process.env.AMAZON_MARKETPLACE_ID ??
        'APJ6JRA9NG5V4'
      return [single]
    })()
    const marketplaceId = marketplaceIds[0] // for pagination's NextToken query reuse
    const limit = options.limit ?? 1000

    // Build the query — exactly one of CreatedAfter / LastUpdatedAfter.
    // SP-API docs: at least one of CreatedAfter or LastUpdatedAfter is required.
    const query: Record<string, unknown> = {
      MarketplaceIds: marketplaceIds,
      MaxResultsPerPage: 100, // SP-API max
    }
    // SP-API rejects CreatedBefore / LastUpdatedBefore values within ~2
    // minutes of "now" (its data-propagation window). Use 3 min for safety.
    const SP_API_CLOCK_SKEW_MS = 180_000
    if (options.from && options.to) {
      // Explicit window — used by the historical backfill runner. SP-API
      // accepts CreatedAfter + CreatedBefore together.
      const minAgo = new Date(Date.now() - SP_API_CLOCK_SKEW_MS)
      const upperBound = options.to.getTime() > minAgo.getTime() ? minAgo : options.to
      query.CreatedAfter = options.from.toISOString()
      query.CreatedBefore = upperBound.toISOString()
    } else if (options.since) {
      const minAgo = new Date(Date.now() - SP_API_CLOCK_SKEW_MS)
      const cursor = options.since.getTime() > minAgo.getTime() ? minAgo : options.since
      query.LastUpdatedAfter = cursor.toISOString()
    } else {
      const days = options.daysBack ?? 30
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
      query.CreatedAfter = cutoff.toISOString()
    }

    // P5.1 — the same window, in the 2026-01-01 parameter names. Derived from
    // the v0 query rather than decided a second time: two names for one fact is
    // the shape of every drift defect in this area.
    const query2026: Record<string, unknown> = Object.fromEntries(
      Object.entries(query).map(([key, value]) => [key.charAt(0).toLowerCase() + key.slice(1), value]),
    )
    query2026.includedData = [...ORDERS_2026_INCLUDED_DATA]

    const use2026 = amazonOrders2026Enabled()

    const collected: AmazonOrderRaw[] = []
    let nextToken: string | undefined

    while (true) {
      try {
        let orders: AmazonOrderRaw[]

        if (use2026) {
          // `searchOrders` replaces `getOrders`; the cursor is `paginationToken`
          // and the next one arrives under `pagination.nextToken`. The page also
          // carries its items, so `fetchOrderItems` needs no second call.
          const res = (await sp.callAPI({
            operation: 'searchOrders',
            endpoint: 'orders',
            // The library reads the version from `options.version`. A top-level
            // `version` key is accepted by the object literal and IGNORED by the
            // client, which would send 2026 parameters to v0 — a silent no-op.
            options: { version: AMAZON_ORDERS_2026_VERSION },
            // 🔴 P5.1 / probe 2026-09-21 — page 2 keeps the WHOLE page-1 query and only
            // ADDS the cursor. Sending `paginationToken` with `includedData` alone is
            // what this used to do, and Amazon answered, live:
            //
            //   "The input you have submitted is not valid. One and only one of
            //    createdAfter or lastUpdatedAfter must be provided."
            //
            // So the window is not remembered by the token — it must be repeated on
            // every page. The old shape fetched page 1 and then failed on page 2, which
            // no test could see because every test stubs a single page, and no
            // production run could see because the switch has never been on.
            query: nextToken
              ? { ...query2026, paginationToken: nextToken }
              : query2026,
          })) as SearchOrdersResponse2026
          const page = toV0Page(res)
          orders = page.orders
          nextToken = page.nextToken
        } else {
          const callQuery: Record<string, unknown> = nextToken
            ? { MarketplaceIds: marketplaceIds, NextToken: nextToken }
            : query

          const res: any = await sp.callAPI({
            operation: 'getOrders',
            endpoint: 'orders',
            query: callQuery,
          })

          const payload = res?.payload ?? res
          orders = payload?.Orders ?? []
          nextToken = payload?.NextToken
        }

        collected.push(...orders)

        if (collected.length >= limit) {
          return collected.slice(0, limit)
        }

        if (!nextToken) {
          return collected
        }

        // Be a polite citizen — getOrders is rate-limited to 0.0167 req/s
        // burst 20, and searchOrders declares a 180 s restore rate. The library
        // throttles for us when auto_request_throttled is on, but a small pause
        // keeps log noise down.
        await sleep(250)
      } catch (error) {
        console.error(
          '[Amazon] fetchOrders failed:',
          extractErrorMessage(error)
        )
        throw error
      }
    }
  }

  /**
   * Fetch a single order by AmazonOrderId via SP-API `getOrder`.
   *
   * Unlike `getOrders` (ListOrders), this endpoint returns OrderTotal
   * for orders in ALL statuses including Pending. Used by the OX.0
   * stale-total backfill to repair orders that were ingested at €0.00
   * and never picked up a subsequent ListOrders update.
   *
   * Returns null if Amazon reports the order does not exist (404),
   * throws on other errors.
   */
  async fetchOrderById(amazonOrderId: string, accountId?: string): Promise<AmazonOrderRaw | null> {
    // Review #9 — an order sync reads every part of one order through the account it stamps.
    const sp = await this.getClient(accountId)
    try {
      if (amazonOrders2026Enabled()) {
        // P5.1 — `getOrder` exists in both versions, so the version must be
        // named on the call. Without it the library picks the OLDEST one that
        // has the operation, which is v0, and the pin would be a no-op.
        const res = (await sp.callAPI({
          operation: 'getOrder',
          endpoint: 'orders',
          options: { version: AMAZON_ORDERS_2026_VERSION },
          path: { orderId: amazonOrderId },
          query: { includedData: [...ORDERS_2026_INCLUDED_DATA] },
        })) as GetOrderResponse2026 | null
        const order = orderOf(res)
        if (!order || !order.orderId) return null
        // The items came with it; hold them for the ingest's separate call.
        rememberOrderItems(order.orderId, toV0OrderItems(order))
        return toV0Order(order)
      }

      const res: any = await sp.callAPI({
        operation: 'getOrder',
        endpoint: 'orders',
        path: { orderId: amazonOrderId },
      })
      const payload = res?.payload ?? res
      // SP-API returns the order object directly under payload for getOrder
      return (payload ?? null) as AmazonOrderRaw | null
    } catch (error: any) {
      const msg = extractErrorMessage(error)
      if (msg?.includes('NotFound') || error?.statusCode === 404) return null
      console.error('[Amazon] fetchOrderById failed:', msg)
      throw error
    }
  }

  /* ────────────────────────────────────────────────────────────── */
  /*  fetchFBAInventory                                             */
  /* ────────────────────────────────────────────────────────────── */

  /**
   * Fetch real-time FBA inventory via SP-API getInventorySummaries.
   *
   * Two callers:
   *   - The /api/amazon/inventory/sync route (manual)
   *   - The 15-min amazon-inventory-sync.job cron
   *
   * Coverage caveat: this endpoint ONLY returns FBA-managed inventory.
   * MFN/FBM SKUs are absent from the response — the caller MUST treat
   * "absent" as "no information" (NOT zero), so MFN stock numbers are
   * preserved by the cron. Sellers running mixed FBA+FBM cannot infer
   * total stock from this endpoint alone; the catalog refresh report
   * (GET_MERCHANT_LISTINGS_ALL_DATA) carries MFN numbers.
   *
   * Multi-condition handling: if a SKU has rows for multiple conditions
   * (e.g. New + Used), we SUM the quantities. Most sellers run "New"
   * only; the SUM is the safe default — better to overstate by a few
   * than starve a listing.
   *
   * Pagination via nextToken (camelCase, unlike Orders V0). Library
   * throttles for us; a 250 ms pause keeps log noise down.
   */
  async fetchFBAInventory(
    options: { marketplaceId?: string; sellerSkus?: string[] } = {},
  ): Promise<FBAInventoryRow[]> {
    const sp = await this.getClient()
    const marketplaceId =
      options.marketplaceId ??
      process.env.AMAZON_MARKETPLACE_ID ??
      'APJ6JRA9NG5V4'

    const baseQuery: Record<string, unknown> = {
      details: true,
      granularityType: 'Marketplace',
      granularityId: marketplaceId,
      marketplaceIds: [marketplaceId],
    }
    if (options.sellerSkus && options.sellerSkus.length > 0) {
      // SP-API caps sellerSkus per request at 50; caller is responsible
      // for chunking if they want more than that.
      baseQuery.sellerSkus = options.sellerSkus.slice(0, 50)
    }

    // Group by SKU as we paginate so multi-condition rows for the same
    // SKU can be summed in one pass.
    const bySku = new Map<string, FBAInventoryRow>()
    let nextToken: string | undefined

    while (true) {
      try {
        const callQuery: Record<string, unknown> = nextToken
          ? { ...baseQuery, nextToken }
          : baseQuery

        const res: any = await (sp as any).callAPI({
          operation: 'getInventorySummaries',
          endpoint: 'fbaInventory',
          query: callQuery,
        })

        const payload = res?.payload ?? res
        const summaries = payload?.inventorySummaries ?? []

        for (const s of summaries as Array<{
          sellerSku?: string
          asin?: string
          fnSku?: string
          totalQuantity?: number
          lastUpdatedTime?: string
          inventoryDetails?: {
            fulfillableQuantity?: number
            inboundWorkingQuantity?: number
            inboundShippedQuantity?: number
            inboundReceivingQuantity?: number
            unfulfillableQuantity?: { totalUnfulfillableQuantity?: number } | number
            reservedQuantity?: { totalReservedQuantity?: number }
          }
        }>) {
          if (!s.sellerSku) continue
          const det = s.inventoryDetails ?? {}
          const fulfillable = det.fulfillableQuantity ?? 0
          // Step 4 — the three inbound buckets stay apart (the Matrix shows them); `inbound` is still their sum.
          const working = det.inboundWorkingQuantity ?? 0
          const shipped = det.inboundShippedQuantity ?? 0
          const receiving = det.inboundReceivingQuantity ?? 0
          const inbound = working + shipped + receiving
          const reserved = det.reservedQuantity?.totalReservedQuantity ?? 0
          // unfulfillableQuantity in the SP-API model is sometimes an
          // object with totalUnfulfillableQuantity, sometimes a number.
          // Normalize.
          const unfulfillable =
            typeof det.unfulfillableQuantity === 'object'
              ? det.unfulfillableQuantity?.totalUnfulfillableQuantity ?? 0
              : (det.unfulfillableQuantity as number | undefined) ?? 0

          const existing = bySku.get(s.sellerSku)
          if (existing) {
            existing.fulfillableQuantity += fulfillable
            existing.inboundQuantity += inbound
            existing.inboundWorkingQuantity += working
            existing.inboundShippedQuantity += shipped
            existing.inboundReceivingQuantity += receiving
            existing.reservedQuantity += reserved
            existing.unfulfillableQuantity += unfulfillable
            existing.totalQuantity += s.totalQuantity ?? 0
            // Keep the most recent lastUpdatedTime
            if (
              s.lastUpdatedTime &&
              (!existing.lastUpdatedTime ||
                s.lastUpdatedTime > existing.lastUpdatedTime)
            ) {
              existing.lastUpdatedTime = s.lastUpdatedTime
            }
          } else {
            bySku.set(s.sellerSku, {
              sku: s.sellerSku,
              asin: s.asin ?? null,
              fnsku: s.fnSku ?? null,
              fulfillableQuantity: fulfillable,
              inboundQuantity: inbound,
              inboundWorkingQuantity: working,
              inboundShippedQuantity: shipped,
              inboundReceivingQuantity: receiving,
              reservedQuantity: reserved,
              unfulfillableQuantity: unfulfillable,
              totalQuantity: s.totalQuantity ?? 0,
              lastUpdatedTime: s.lastUpdatedTime ?? null,
            })
          }
        }

        nextToken = payload?.nextToken
        if (!nextToken) {
          return Array.from(bySku.values())
        }
        await sleep(250)
      } catch (error) {
        console.error(
          '[Amazon] fetchFBAInventory failed:',
          extractErrorMessage(error),
        )
        throw error
      }
    }
  }

  /**
   * Fetch line items for a single order. SP-API getOrderItems is
   * paginated separately from getOrders and uses its own NextToken.
   * Order item arrays are usually small (<10) — pagination only kicks
   * in for bulk B2B shipments.
   */
  async fetchOrderItems(amazonOrderId: string, accountId?: string): Promise<AmazonOrderItemRaw[]> {
    const sp = await this.getClient(accountId)

    if (amazonOrders2026Enabled()) {
      // P5.1 — Orders 2026-01-01 has NO getOrderItems. The items come attached
      // to the order, so the usual path is a hand-off from the fetch that just
      // ran, and only an order we have not seen costs a call.
      const attached = takeOrderItems(amazonOrderId)
      if (attached) return attached

      const res = (await sp.callAPI({
        operation: 'getOrder',
        endpoint: 'orders',
        options: { version: AMAZON_ORDERS_2026_VERSION },
        path: { orderId: amazonOrderId },
        query: { includedData: [...ORDERS_2026_INCLUDED_DATA] },
      })) as GetOrderResponse2026 | null
      const order = orderOf(res)
      return order ? toV0OrderItems(order) : []
    }

    const collected: AmazonOrderItemRaw[] = []
    let nextToken: string | undefined

    while (true) {
      try {
        const res: any = await sp.callAPI({
          operation: 'getOrderItems',
          endpoint: 'orders',
          path: { orderId: amazonOrderId },
          query: nextToken ? { nextToken } : undefined,
        })

        const payload = res?.payload ?? res
        const items: AmazonOrderItemRaw[] = payload?.OrderItems ?? []
        collected.push(...items)

        nextToken = payload?.NextToken
        if (!nextToken) {
          return collected
        }
        await sleep(250)
      } catch (error) {
        console.error(
          `[Amazon] fetchOrderItems failed for ${amazonOrderId}:`,
          extractErrorMessage(error)
        )
        throw error
      }
    }
  }

  /* ────────────────────────────────────────────────────────────── */
  /*  S.0 / C-3 — getListingState                                   */
  /*  Its one caller is the preflight report's live diff            */
  /*  (amazon/preflight-report.service.ts): price, quantity,        */
  /*  listingStatus, title in one marketplace. The listing's        */
  /*  "Refresh from Amazon" (listings/resync.service.ts) does not   */
  /*  use it: it reads by the seller SKU on the listing's own       */
  /*  account. Unlike fetchProductDetails, this takes an explicit   */
  /*  marketplaceId (SP-API ID like A1RKKUPIHCS9HS).                */
  /* ────────────────────────────────────────────────────────────── */
  async getListingState(
    sku: string,
    marketplaceId: string,
  ): Promise<{
    price: number | null
    quantity: number | null
    listingStatus: string | null
    title: string | null
    asin: string | null
  }> {
    const sellerId =
      (await getAmazonSellerId())
    if (!sellerId) {
      throw new Error(
        'AMAZON_SELLER_ID (or AMAZON_MERCHANT_ID) env var not set; cannot call getListingsItem.',
      )
    }

    const sp = await this.getClient()
    const res: any = await sp.callAPI({
      operation: 'getListingsItem',
      endpoint: 'listingsItems',
      path: { sellerId, sku },
      query: {
        marketplaceIds: [marketplaceId],
        includedData: ['summaries', 'attributes', 'offers'],
      },
    })

    const summaries = res?.summaries
    const summary =
      Array.isArray(summaries) && summaries.length > 0 ? summaries[0] : null

    // Listing status surfaces under different keys on different SP-API
    // shapes. `status` carries a string array (e.g. ['BUYABLE']) on
    // recent versions; older shapes use itemStatus. Default to null
    // rather than guessing — the route will leave the field unchanged
    // if the marketplace doesn't return it.
    const rawStatus =
      (Array.isArray(summary?.status) ? summary.status[0] : summary?.status) ??
      summary?.itemStatus ??
      null

    let price: number | null = null
    let quantity: number | null = null
    const offers = res?.offers
    if (Array.isArray(offers) && offers.length > 0) {
      const offer = offers[0]
      const amount = offer?.buyingPrice?.listingPrice?.amount
      const parsedPrice = amount != null ? parseFloat(amount) : NaN
      price = Number.isFinite(parsedPrice) ? parsedPrice : null
      const parsedQty = parseInt(offer?.quantity ?? '', 10)
      quantity = Number.isFinite(parsedQty) ? parsedQty : null
    }

    return {
      price,
      quantity,
      listingStatus: typeof rawStatus === 'string' ? rawStatus : null,
      title: typeof summary?.itemName === 'string' ? summary.itemName : null,
      asin: typeof res?.asin === 'string' ? res.asin : null,
    }
  }

  /**
   * Shared return type for listing/catalog detection calls.
   */
  private _emptyDetectResult() {
    return {
      productType: null as string | null,
      variationTheme: null as string | null,
      browseNodes: null as number[] | null,
      categoryPath: null as string | null,
      asin: null as string | null,
      title: null as string | null,
    }
  }

  /**
   * Detect the real Amazon product type, variation theme, and browse nodes
   * for a SKU by calling getListingsItem + searchCatalogItems for
   * classifications. Used by the "Detect from my live listing" button.
   */
  async detectProductTypeFromSku(
    sku: string,
    marketplaceId: string,
  ): Promise<ReturnType<typeof this._emptyDetectResult>> {
    const sellerId =
      (await getAmazonSellerId())
    if (!sellerId) {
      throw new Error('AMAZON_SELLER_ID (or AMAZON_MERCHANT_ID) env var not set.')
    }
    const sp = await this.getClient()
    const res: any = await sp.callAPI({
      operation: 'getListingsItem',
      endpoint: 'listingsItems',
      path: { sellerId, sku },
      query: {
        marketplaceIds: [marketplaceId],
        includedData: ['summaries', 'attributes', 'relationships'],
      },
    })

    const summary = Array.isArray(res?.summaries) && res.summaries.length > 0
      ? res.summaries[0] : null

    const productType = typeof summary?.productType === 'string' ? summary.productType : null
    const vtArr = res?.attributes?.variation_theme
    const variationTheme = Array.isArray(vtArr) && vtArr.length > 0 && typeof vtArr[0]?.name === 'string'
      ? vtArr[0].name : null
    const detectedAsin = typeof res?.asin === 'string' ? res.asin : null

    // Fetch browse nodes via the catalog search using the ASIN we just got
    let browseNodes: number[] | null = null
    let categoryPath: string | null = null
    if (detectedAsin) {
      try {
        const { browseNodes: bn, categoryPath: cp } =
          await this._detectBrowseNodesFromAsin(detectedAsin, marketplaceId, sp)
        browseNodes = bn
        categoryPath = cp
      } catch { /* non-fatal */ }
    }

    return { productType, variationTheme, browseNodes, categoryPath,
      asin: detectedAsin, title: typeof summary?.itemName === 'string' ? summary.itemName : null }
  }

  /**
   * Detect productType, browse nodes, and category path from any ASIN
   * (competitor or reference) using searchCatalogItems.
   *
   * Uses searchCatalogItems (not getCatalogItem) because the search endpoint
   * works for any public ASIN on the marketplace without requiring the caller
   * to own the item — getCatalogItem returns "Access denied" for ASINs the
   * seller doesn't have a listing for.
   */
  async detectProductTypeFromAsin(
    asin: string,
    marketplaceId: string,
  ): Promise<ReturnType<typeof this._emptyDetectResult>> {
    const sp = await this.getClient()
    const res: any = await (sp as any).callAPI({
      operation: 'searchCatalogItems',
      endpoint: 'catalogItems',
      version: '2022-04-01',
      query: {
        marketplaceIds: [marketplaceId],
        identifiers: [asin],
        identifiersType: 'ASIN',
        includedData: ['summaries', 'classifications', 'productTypes'],
      },
    })

    const item = Array.isArray(res?.items) ? res.items.find((item: any) => item?.asin === asin) : null
    const summary = Array.isArray(item?.summaries)
      ? item.summaries.find((summary: any) => summary?.marketplaceId === marketplaceId) : null

    // Catalog Items 2022-04-01 returns productTypes beside summaries, grouped by market.
    const rawPt = Array.isArray(item?.productTypes)
      ? item.productTypes.find((type: any) => type?.marketplaceId === marketplaceId)?.productType : null
    const productType = typeof rawPt === 'string' ? rawPt : null

    // browse nodes + category path from classifications
    const { browseNodes, categoryPath } = extractClassifications(item?.classifications, marketplaceId)

    return {
      productType,
      variationTheme: null, // not available without seller credentials
      browseNodes,
      categoryPath,
      asin,
      title: typeof summary?.itemName === 'string' ? summary.itemName : null,
    }
  }

  /** Internal helper: fetch classifications for a known ASIN using
   *  searchCatalogItems (avoids the getCatalogItem access restriction). */
  private async _detectBrowseNodesFromAsin(
    asin: string,
    marketplaceId: string,
    sp: any,
  ): Promise<{ browseNodes: number[] | null; categoryPath: string | null }> {
    const res: any = await (sp as any).callAPI({
      operation: 'searchCatalogItems',
      endpoint: 'catalogItems',
      version: '2022-04-01',
      query: {
        marketplaceIds: [marketplaceId],
        identifiers: [asin],
        identifiersType: 'ASIN',
        includedData: ['classifications'],
      },
    })
    const item = Array.isArray(res?.items) ? res.items.find((item: any) => item?.asin === asin) : null
    return extractClassifications(item?.classifications, marketplaceId)
  }

  /**
   * Fallback catalog fetch using the Listings Items API (getListingsItem
   * per SKU) for marketplaces where GET_MERCHANT_LISTINGS_ALL_DATA report
   * is unavailable (e.g. FR/ES/UK on Pan-EU FBA accounts where the seller
   * is not explicitly registered on those marketplaces).
   *
   * Calls getListingsItem for each SKU with includedData=['summaries',
   * 'relationships'] to also capture parentAsin for variation children.
   * SKUs that don't exist in the given marketplace are silently skipped.
   *
   * Rate limit: getListingsItem is 2 req/s — the SP client's
   * auto_request_throttled handles backoff automatically.
   */
  async fetchCatalogViaListingsItems(
    skus: string[],
    marketplaceId: string,
  ): Promise<CatalogItem[]> {
    const sellerId = (await getAmazonSellerId())
    if (!sellerId) throw new Error('AMAZON_SELLER_ID not set')

    const sp = await this.getClient()
    const results: CatalogItem[] = []

    for (const sku of skus) {
      try {
        const res: any = await sp.callAPI({
          operation: 'getListingsItem',
          endpoint: 'listingsItems',
          path: { sellerId, sku },
          query: {
            marketplaceIds: [marketplaceId],
            includedData: ['summaries', 'relationships', 'offers'],
          },
        })

        const asin: string | null = typeof res?.asin === 'string' ? res.asin : null
        if (!asin) continue // SKU not listed in this marketplace

        // Listing status
        const summaries = res?.summaries ?? []
        const summary = summaries[0] ?? null
        const rawStatus =
          (Array.isArray(summary?.status) ? summary.status[0] : summary?.status) ??
          summary?.itemStatus ?? 'Active'
        const title: string | null = typeof summary?.itemName === 'string' ? summary.itemName : null

        // Parent ASIN from relationships (variation children only)
        const relationships: any[] = res?.relationships ?? []
        const variationRel = relationships.find(r => r.type === 'VARIATION' && r.parentAsin)
        const parentAsin: string | null = variationRel?.parentAsin ?? null

        // Price from offers
        let price = 0
        let quantity = 0
        const offers: any[] = res?.offers ?? []
        if (offers.length > 0) {
          const amount = offers[0]?.buyingPrice?.listingPrice?.amount
          const parsed = parseFloat(amount ?? '')
          if (Number.isFinite(parsed)) price = parsed
          const parsedQty = parseInt(offers[0]?.quantity ?? '', 10)
          if (Number.isFinite(parsedQty)) quantity = parsedQty
        }

        results.push({
          sku,
          asin,
          parentAsin,
          variationTheme: null,
          price,
          quantity,
          title: title ?? '',
          status: typeof rawStatus === 'string' ? rawStatus : 'Active',
        })
      } catch {
        // 404 = SKU not present in this marketplace — expected, skip silently
      }
    }

    console.log(`[Amazon] fetchCatalogViaListingsItems ${marketplaceId}: ${results.length}/${skus.length} SKUs found`)
    return results
  }

  /**
   * GTIN.2 — infer brand-level GTIN exemption from existing Amazon
   * listings for the seller. Amazon doesn't expose a "do I have GTIN
   * exemption" endpoint cleanly; the strongest available signal is
   * "this seller has an active listing under this brand without a
   * GTIN," because Amazon would have rejected the listing creation
   * if the brand wasn't exempt.
   *
   * Picks one ACTIVE Amazon ChannelListing for the brand from local
   * DB, calls getListingsItem on its SKU, and inspects the
   * `attributes.gtin` + `externally_assigned_product_identifier`
   * keys. Absence implies exemption.
   *
   * Returns:
   *   - inferred: 'exempt' when the listing has no GTIN attribute
   *   - inferred: 'not_exempt' when a GTIN is present
   *   - inferred: 'unknown' when no listings exist for the brand,
   *     SP-API isn't configured, or the call fails
   *
   * Cached in-process for 5 minutes per (brand, marketplaceId) to
   * avoid burning rate limits on every wizard mount.
   */
  async inferBrandGtinExemption(
    brand: string,
    countryCode: string,
  ): Promise<{
    inferred: 'exempt' | 'not_exempt' | 'unknown'
    evidenceSku?: string
    evidenceAsin?: string
    reason: string
  }> {
    const trimmedBrand = brand.trim()
    const cc = countryCode.trim().toUpperCase()
    if (!trimmedBrand || !cc) {
      return { inferred: 'unknown', reason: 'brand and country required' }
    }
    if (!(await this.isConfigured())) {
      return { inferred: 'unknown', reason: 'SP-API not configured' }
    }
    const cacheKey = `${trimmedBrand}|${cc}`
    const cached = AmazonService._exemptionCache.get(cacheKey)
    if (cached && Date.now() - cached.at < AmazonService.EXEMPTION_TTL_MS) {
      return cached.value
    }
    // Country code → SP-API marketplaceId. The map mirrors the one in
    // tracking-pushback.job; lifting both into a shared module is
    // tracked in TECH_DEBT but not blocking this fix.
    const marketplaceId = AmazonService._countryToMarketplace[cc]
    if (!marketplaceId) {
      const value = {
        inferred: 'unknown' as const,
        reason: `no SP-API marketplaceId for country ${cc}`,
      }
      AmazonService._exemptionCache.set(cacheKey, { at: Date.now(), value })
      return value
    }
    // Lazy require to avoid a circular import — prisma client is a
    // sibling concern to the SP-API client class.
    const prismaMod = await import('../../db.js')
    const prisma = prismaMod.default
    const listing = await prisma.channelListing.findFirst({
      where: {
        channel: 'AMAZON',
        marketplace: cc,
        listingStatus: 'ACTIVE',
        product: { brand: trimmedBrand },
      },
      include: {
        product: { select: { sku: true } },
      },
    })
    if (!listing || !listing.product?.sku) {
      const value = {
        inferred: 'unknown' as const,
        reason: 'no existing Amazon listings under this brand',
      }
      AmazonService._exemptionCache.set(cacheKey, { at: Date.now(), value })
      return value
    }
    const evidenceSku = listing.product.sku
    let res: any
    try {
      const sp = await this.getClient()
      res = await sp.callAPI({
        operation: 'getListingsItem',
        endpoint: 'listingsItems',
        path: { sellerId: (await getAmazonSellerId()), sku: evidenceSku },
        query: {
          marketplaceIds: [marketplaceId],
          includedData: ['summaries', 'attributes', 'identifiers'],
        },
      })
    } catch (err) {
      // SP-API failure — return unknown but don't cache the failure
      // for the full TTL; let the next wizard mount retry.
      return {
        inferred: 'unknown',
        reason: `SP-API getListingsItem failed: ${
          err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)
        }`,
      }
    }
    // Inspect the listing for GTIN absence. SP-API responses use a
    // few different shapes across marketplace versions; we check both
    // attributes.gtin and identifiers[].identifierType === 'GTIN'.
    const attrs = res?.attributes ?? {}
    const hasGtinAttr =
      Array.isArray(attrs.gtin) && attrs.gtin.length > 0 && attrs.gtin[0]?.value
    const identifiers = res?.identifiers
    let hasGtinIdentifier = false
    if (Array.isArray(identifiers)) {
      for (const block of identifiers) {
        const codes = block?.identifiers
        if (!Array.isArray(codes)) continue
        if (codes.some((c: any) => c?.identifierType?.toString().toUpperCase().includes('GTIN'))) {
          hasGtinIdentifier = true
          break
        }
      }
    }
    const summary = Array.isArray(res?.summaries) ? res.summaries[0] : null
    const asin = typeof res?.asin === 'string' ? res.asin : summary?.asin
    let value: {
      inferred: 'exempt' | 'not_exempt' | 'unknown'
      evidenceSku?: string
      evidenceAsin?: string
      reason: string
    }
    if (!hasGtinAttr && !hasGtinIdentifier) {
      value = {
        inferred: 'exempt',
        evidenceSku: evidenceSku,
        evidenceAsin: typeof asin === 'string' ? asin : undefined,
        reason: 'existing listing accepted by Amazon without a GTIN',
      }
    } else {
      value = {
        inferred: 'not_exempt',
        evidenceSku: evidenceSku,
        evidenceAsin: typeof asin === 'string' ? asin : undefined,
        reason: 'existing listing carries a GTIN — exemption not required / not granted',
      }
    }
    AmazonService._exemptionCache.set(cacheKey, { at: Date.now(), value })
    return value
  }

  // ── GTIN.2 — in-process exemption-inference cache ────────────
  private static _exemptionCache = new Map<
    string,
    {
      at: number
      value: {
        inferred: 'exempt' | 'not_exempt' | 'unknown'
        evidenceSku?: string
        evidenceAsin?: string
        reason: string
      }
    }
  >()
  private static EXEMPTION_TTL_MS = 5 * 60 * 1000
  private static _countryToMarketplace: Record<string, string> = {
    IT: 'APJ6JRA9NG5V4',
    DE: 'A1PA6795UKMFR9',
    FR: 'A13V1IB3VIYZZH',
    ES: 'A1RKKUPIHCS9HS',
    UK: 'A1F83G8C2ARO7P',
    GB: 'A1F83G8C2ARO7P',
    NL: 'A1805IZSGTT6HS',
    SE: 'A2NODRKZP88ZB9',
    PL: 'A1C3SOZRARQ6R3',
    US: 'ATVPDKIKX0DER',
  }

  /**
   * Pull financial events for a date window from /finances/v0/financialEvents.
   * Returns the raw FinancialEvents payload. Handles NextToken pagination.
   * Rate limit: 0.5 req/s — caller must sleep between chunks.
   */
  /** `once`: "too many calls" is an error at once, not a wait and another try (a read that has time until tomorrow must not stand in the way). */
  async fetchFinancialEvents(postedAfter: Date, postedBefore: Date, options: { accountId?: string; once?: boolean } = {}): Promise<FinancialEventsPayload> {
    const sp = options.once ? await getAmazonSpClient(options.accountId, { auto_request_throttled: false }) : await this.getClient(options.accountId)
    const allOrderEvents: AmazonOrderFinancialEvent[] = []
    const allRefundEvents: AmazonRefundEvent[] = []
    const allServiceFeeEvents: AmazonServiceFeeEvent[] = []
    let nextToken: string | undefined

    do {
      const res: any = await sp.callAPI({
        operation: 'listFinancialEvents',
        endpoint: 'finances',
        query: {
          PostedAfter: postedAfter.toISOString(),
          PostedBefore: postedBefore.toISOString(),
          MaxResultsPerPage: 100,
          ...(nextToken ? { NextToken: nextToken } : {}),
        },
      })

      const fe = res?.FinancialEvents ?? {}
      // DA-RT.17 — Amazon's SP-API listFinancialEvents response field
      // for shipped-order events is `ShipmentEventList`, NOT
      // `OrderFinancialEventList` (which doesn't exist in the SP-API
      // schema). The previous lookup silently dropped every shipment
      // event since this code was written, leaving Store C of the
      // 3-way drift recon perpetually empty. Both keys appear here
      // as a temporary safety net in case some other Amazon endpoint
      // version returns the older name.
      if (Array.isArray(fe.ShipmentEventList)) allOrderEvents.push(...fe.ShipmentEventList)
      if (Array.isArray(fe.OrderFinancialEventList)) allOrderEvents.push(...fe.OrderFinancialEventList)
      if (Array.isArray(fe.RefundEventList)) allRefundEvents.push(...fe.RefundEventList)
      if (Array.isArray(fe.ServiceFeeEventList)) allServiceFeeEvents.push(...fe.ServiceFeeEventList)
      nextToken = res?.NextToken ?? undefined

      if (nextToken) await sleep(2100)
    } while (nextToken)

    return { orderEvents: allOrderEvents, refundEvents: allRefundEvents, serviceFeeEvents: allServiceFeeEvents }
  }

  /**
   * Pull financial events for a single order from /finances/v0/orders/{orderId}/financialEvents.
   * Used for targeted backfill when we have the Amazon order ID.
   */
  async fetchFinancialEventsByOrderId(amazonOrderId: string): Promise<AmazonOrderFinancialEvent | null> {
    const sp = await this.getClient()
    try {
      const res: any = await sp.callAPI({
        operation: 'listFinancialEventsByOrderId',
        endpoint: 'finances',
        path: { orderId: amazonOrderId },
      })
      // DA-RT.17 — see fetchFinancialEvents above. Amazon's actual
      // response key is ShipmentEventList; OrderFinancialEventList
      // doesn't exist in the SP-API schema.
      const events =
        res?.FinancialEvents?.ShipmentEventList ??
        res?.FinancialEvents?.OrderFinancialEventList ??
        []
      return events[0] ?? null
    } catch (err) {
      console.warn('[amazon] fetchFinancialEventsByOrderId failed', amazonOrderId, err instanceof Error ? err.message : String(err))
      return null
    }
  }

  /**
   * Fetch the full listing attributes for a single SKU from the Listings
   * Items API. Used by the flat-file pull reconciliation flow to hydrate
   * ChannelListing.platformAttributes with 100% accurate Amazon data.
   *
   * Returns null when the SKU is not listed in the given marketplace.
   */
  async fetchListingForFlatFile(
    sku: string,
    marketplaceId: string,
  ): Promise<{
    asin: string
    attributes: Record<string, any>
    title: string | null
    listingStatus: string | null
    productType: string | null
    relationships: Array<{ type: string; parentAsin?: string; childAsins?: string[] }>
  } | null> {
    const sellerId = (await getAmazonSellerId())
    if (!sellerId) throw new Error('AMAZON_SELLER_ID not configured')

    const sp = await this.getClient()
    try {
      const res: any = await sp.callAPI({
        operation: 'getListingsItem',
        endpoint: 'listingsItems',
        path: { sellerId, sku },
        query: {
          marketplaceIds: [marketplaceId],
          includedData: ['attributes', 'summaries', 'relationships'],
        },
      })

      const summaries: any[] = res?.summaries ?? []
      const summary = summaries[0] ?? null

      // ASIN is nested inside summaries[0].asin — not at the top level.
      // Fall back to res.asin in case a library version surfaces it there.
      const asin: string =
        typeof summary?.asin === 'string' ? summary.asin :
        typeof res?.asin === 'string' ? res.asin : ''
      if (!asin) return null // not listed in this marketplace

      const rawStatus =
        (Array.isArray(summary?.status) ? summary.status[0] : summary?.status) ??
        summary?.itemStatus ?? null
      const title: string | null =
        typeof summary?.itemName === 'string' ? summary.itemName : null
      const productType: string | null =
        typeof summary?.productType === 'string' ? summary.productType : null

      const attributes: Record<string, any> = (res?.attributes as Record<string, any>) ?? {}
      const relationships: any[] = res?.relationships ?? []

      return {
        asin,
        attributes,
        title,
        listingStatus: typeof rawStatus === 'string' ? rawStatus : null,
        productType,
        relationships,
      }
    } catch {
      return null // 404 or rate-limit exhaustion — treat as not listed
    }
  }
}

// ── Module-level helpers ────────────────────────────────────────────────

/**
 * Extract browse node IDs and a human-readable category path from the
 * `classifications` array returned by searchCatalogItems.
 *
 * Catalog Items 2022-04-01 groups classifications by marketplaceId.
 * Only assigned leaf IDs are browse nodes; ancestors provide the display path.
 * The singular categoryPath describes the first valid classification. Separate
 * branches must never be concatenated into a made-up breadcrumb.
 */
export function extractClassifications(
  classifications: any[] | null | undefined,
  marketplaceId: string,
): { browseNodes: number[] | null; categoryPath: string | null } {
  if (!Array.isArray(classifications) || classifications.length === 0) {
    return { browseNodes: null, categoryPath: null }
  }

  const nodes: number[] = []
  let categoryPath: string | null = null
  for (const group of classifications) {
    if (group?.marketplaceId !== marketplaceId || !Array.isArray(group.classifications)) continue
    for (const leaf of group.classifications) {
      const id = leaf?.classificationId
      if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) continue
      if (!nodes.includes(Number(id))) nodes.push(Number(id))
      if (categoryPath) continue
      const parts: string[] = []
      const seen = new Set<unknown>()
      let node = leaf
      while (node && !seen.has(node) && seen.size < 64) {
        seen.add(node)
        if (typeof node.displayName === 'string' && node.displayName.trim()) parts.unshift(node.displayName.trim())
        node = node.parent
      }
      // A cyclic/truncated tree cannot supply a trustworthy full breadcrumb.
      if (!node && parts.length) categoryPath = parts.join(' › ')
    }
  }

  return {
    browseNodes: nodes.length > 0 ? nodes : null,
    categoryPath,
  }
}
