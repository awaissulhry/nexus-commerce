/** The addresses of the makers under `/marketing/ads/create/`, with the title of the tab of the browser. Read on the server too. */
export const TITLES = { simple: 'New campaign', 'super-wizard': 'SP Super Wizard', quick: 'Quick', guided: 'Guided', single: 'Single campaign', replicate: 'Copy what works', 'sponsored-brands': 'Sponsored Brands', 'sponsored-display': 'Sponsored Display', 'ebay-general': 'eBay General', 'ebay-priority': 'eBay Priority, my keywords', 'ebay-smart': 'eBay Priority, eBay picks', 'ebay-offsite': 'eBay Offsite' } as const
export type MakerPath = keyof typeof TITLES
export const isMakerPath = (v: string): v is MakerPath => Object.prototype.hasOwnProperty.call(TITLES, v)
