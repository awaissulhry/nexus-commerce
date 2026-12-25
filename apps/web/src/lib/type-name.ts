/**
 * A product type as a person reads it: Amazon writes "PROTECTIVE_GEAR", the page says "Protective gear". A name that somebody typed
 * ("Giacca moto") stays as it is. The stored value never changes: this is only what the page shows.
 */
export function typeName(type: string): string {
  if (!/^[A-Z0-9]+(?:_[A-Z0-9]+)*$/.test(type)) return type
  const words = type.toLowerCase().replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
