/**
 * A long list that stands behind a tab at the tab's own address (Stock, Buying) names itself when its last filter goes: a plain address is
 * the tab's, so the list a person is working in would turn into another page under their hands.
 */
export const stayLong = (address: string): string => (address.includes('?') ? address : `${address}?list=all`)
