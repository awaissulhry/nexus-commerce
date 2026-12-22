/** The countries that give their addresses no postal code (Universal Postal Union): an address there is complete without one. Pure. */
export const NO_POSTAL_CODES: readonly string[] = Object.freeze([
  'AE', 'AG', 'AO', 'AW', 'BF', 'BI', 'BJ', 'BS', 'BW', 'BZ', 'CD', 'CF', 'CG', 'CI', 'CM', 'DJ', 'DM', 'ER', 'FJ', 'GD', 'GM', 'GQ', 'GY', 'HK', 'KI', 'KM', 'KP',
  'ML', 'MO', 'MR', 'MW', 'NR', 'NU', 'QA', 'RW', 'SB', 'SC', 'SL', 'SR', 'ST', 'SY', 'TG', 'TK', 'TL', 'TO', 'TV', 'UG', 'VU', 'YE', 'ZW',
])

/** Whether an address in this country has a postal code to say (an unknown country: yes, it is asked). */
export const hasPostalCodes = (country: string | null | undefined): boolean => !NO_POSTAL_CODES.includes((country ?? '').trim().toUpperCase())
