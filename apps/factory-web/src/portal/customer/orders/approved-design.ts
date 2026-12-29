import type { OrderLine, OrderRecord } from './api'

/**
 * The lines as "Where your order is" draws them: one without a design of its own shows what the customer said yes to for it (the server says whose
 * design it is: never another product's). Only for looking: such a line still has no design of its own (./line-waits.ts), so one can go on it.
 */
export function linesToLookAt(lines: readonly OrderLine[], designs: OrderRecord['order']['approvedDesigns']): readonly OrderLine[] {
  if (!designs || designs.length === 0) return lines
  return lines.map((line) => {
    if (line.mockup || line.pictures?.front?.small?.url || line.pictures?.back?.small?.url) return line
    const design = designs.find((one) => one.lineId === line.id)
    return design ? { ...line, mockup: { name: design.name, pages: 1, fileId: design.fileId } } : line
  })
}
