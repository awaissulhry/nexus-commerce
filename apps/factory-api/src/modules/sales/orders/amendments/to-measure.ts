import type { AmendLineInput } from '@nexus/factory-domain/sales/amendments/amendments'
import { TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import type { LineDetailsBody } from '../line-details'

/**
 * A NEW row of an order's change that says "made to measure" for several people becomes one line for each: one garment, one basket, one sheet of
 * measures. Its other sizes stay one line. What was typed beside the row (the customer's note, its leather in words, its own address) goes with each
 * of them. The new ones stand at the end, so the place of every row in the body stays what it was; a body that is divided already is left as it is.
 */
export function eachToMeasureApart<Body extends { readonly lines?: readonly AmendLineInput[] | undefined; readonly lineDetails?: readonly LineDetailsBody[] | undefined }>(body: Body): Body {
  const sent = body.lines ?? []
  const added: AmendLineInput[] = []
  const details: LineDetailsBody[] = []
  const lines = sent.map((line, index) => {
    const measured = line.id === undefined ? line.sizes?.find((row) => row.size === TO_MEASURE_SIZE && row.quantity > 0) : undefined
    if (!measured) return line
    const others = line.sizes!.filter((row) => row !== measured && row.quantity > 0)
    const more = measured.quantity - (others.length > 0 ? 0 : 1)
    if (more <= 0) return line
    const one = { ...line, sizes: [{ ...measured, quantity: 1 }] }
    const own = body.lineDetails?.find((detail) => detail.newLine === index)
    for (let piece = 0; piece < more; piece += 1) {
      if (own) details.push({ ...own, newLine: sent.length + added.length })
      added.push(one)
    }
    return others.length > 0 ? { ...line, sizes: others } : one
  })
  if (added.length === 0) return body
  return { ...body, lines: [...lines, ...added], ...(details.length > 0 ? { lineDetails: [...body.lineDetails!, ...details] } : {}) }
}
