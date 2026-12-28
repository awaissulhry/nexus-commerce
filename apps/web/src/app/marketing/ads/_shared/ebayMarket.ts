/** The market of an eBay place as every page says it: `EBAY_DE` is DE, and `EBAY_GB` is UK (eBay writes GB, the bar "Where" and the API write UK). */
export const ebayMarket = (marketplace: string): string => marketplace.toUpperCase().replace(/^EBAY_/, '').replace(/^GB$/, 'UK')
