/** Product and ChannelListing numeric storage limits from schema.prisma. Reject loss of precision. */
const decimalFields: Record<string, { precision: number; scale: number }> = {
  basePrice: { precision: 10, scale: 2 }, costPrice: { precision: 10, scale: 2 },
  minPrice: { precision: 10, scale: 2 }, maxPrice: { precision: 10, scale: 2 },
  minMargin: { precision: 5, scale: 2 }, weightValue: { precision: 10, scale: 3 },
  dimLength: { precision: 10, scale: 2 }, dimWidth: { precision: 10, scale: 2 }, dimHeight: { precision: 10, scale: 2 },
  price: { precision: 10, scale: 2 },
}

export function numericStorageError(field: string, value: number): string | null {
  if (!Number.isFinite(value)) return 'Type a number, for example 61.40'
  if (value < 0) return 'This cannot be less than 0'
  if (['totalStock', 'lowStockThreshold', 'quantity'].includes(field)) {
    return !Number.isInteger(value) ? 'Type a whole number, without a part after the point' : value > 2147483647 ? 'This number is too large for this field' : null
  }
  const decimal = decimalFields[field]
  if (!decimal) return null
  if (Number(value.toFixed(decimal.scale)) !== value) return `Use at most ${decimal.scale} digits after the point. The value was not saved`
  if (value >= 10 ** (decimal.precision - decimal.scale)) return 'This number is too large for this field'
  return null
}
