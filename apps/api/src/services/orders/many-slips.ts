/**
 * "Print packing slips" for many orders: one page to print, each slip on its own sheet. An order whose slip cannot be made is
 * named above the paper with the reason and is not printed: a sheet without a slip is found only at the packing table.
 */
import { paperWords, PRINT_AT_PRESS } from '../../lib/paper-prints.js'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { packingSlipHtml, PAPER_LOOK } from '../fiscal-pdf.service.js'
import { paperCss } from '../paper-css.js'

const slips = (n: number): string => `${n} packing slip${n === 1 ? '' : 's'}`

export async function manySlipsHtml(ids: readonly string[]): Promise<string> {
  const sheets: string[] = []
  const wrong: Array<{ id: string; why: string }> = []
  for (const id of ids) {
    try {
      const html = await packingSlipHtml(id)
      sheets.push(html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      logger.warn('[ORDERS API] a packing slip could not be made', { orderId: id, why })
      wrong.push({ id, why })
    }
  }
  const known = wrong.length ? await prisma.order.findMany({ where: { id: { in: wrong.map((one) => one.id) } }, select: { id: true, channelOrderId: true } }) : []
  const who = (id: string): string => { const number = known.find((order) => order.id === id)?.channelOrderId; return number ? `Order ${number}` : 'An order that is not here any more' }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${slips(sheets.length)}</title>
<style>
  ${PAPER_LOOK}${paperCss()}
  body { margin: 0; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px 16px; background: #0f172a; color: white; }
  .bar button { margin-left: auto; padding: 6px 12px; background: white; color: #0f172a; border: none; border-radius: 4px; cursor: pointer; font-weight: 600; }
  .wrong { margin: 0; padding: 12px 16px 12px 32px; background: #fef3c7; color: #78350f; line-height: 1.5; }
  .sheet { break-after: page; padding: 16mm; }
  .sheet:last-child { break-after: auto; }
  @media print { .bar, .wrong { display: none; } .sheet { padding: 0; } }
</style>
</head>
<body>
<div class="bar"><strong>${slips(sheets.length)} ready${wrong.length ? `, ${wrong.length} could not be made` : ''}</strong>${sheets.length ? `<span>To keep a file, choose “Save as PDF” in the print window.</span><button onclick="${PRINT_AT_PRESS}">Print now</button>` : ''}</div>
${wrong.length ? `<ul class="wrong">${wrong.map((one) => `<li><b>${paperWords(who(one.id))}</b>: ${paperWords(one.why)}</li>`).join('')}</ul>` : ''}
${sheets.map((body) => `<div class="sheet">${body}</div>`).join('\n')}
</body>
</html>`
}
