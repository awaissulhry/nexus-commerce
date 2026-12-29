import { writeFileSync } from 'node:fs'
import { webAsks, type Shape, type WebAsk } from './calls'

/** What the web asks, read in a process of its own (it takes 7 GB for four minutes) and written down for the judge: `read.ts <apps/factory-web> <file>`. */
export type Written = null | { t: 'object'; at: string; props: [string, boolean, Written][] } | { t: 'list'; of: Written } | { t: 'either'; of: Written[] } | Exclude<Shape, { t: 'object' | 'list' | 'either' }>
export interface WrittenAsk extends Omit<WebAsk, 'query' | 'body'> {
  readonly query: Written
  readonly body: Written
}
const DEEP = 9
const write = (shape: Shape | null, deep = 0): Written =>
  shape === null ? null : deep > DEEP ? { t: 'any' } : shape.t === 'object' ? { t: 'object', at: shape.at, props: [...shape.props].map(([name, prop]) => [name, prop.maybe, write(prop.shape, deep + 1)]) } : shape.t === 'list' ? { t: 'list', of: write(shape.of, deep + 1) } : shape.t === 'either' ? { t: 'either', of: shape.of.map((entry) => write(entry, deep + 1)) } : shape
export const readBack = (shape: Written): Shape | null =>
  shape === null ? null : shape.t === 'object' ? { t: 'object', at: shape.at, props: new Map(shape.props.map(([name, maybe, inner]) => [name, { shape: readBack(inner)!, maybe }])) } : shape.t === 'list' ? { t: 'list', of: readBack(shape.of)! } : shape.t === 'either' ? { t: 'either', of: shape.of.map((entry) => readBack(entry)!) } : shape

const [, script, web, file] = process.argv
if (script?.endsWith('asks/read.ts') && web && file) writeFileSync(file, JSON.stringify(webAsks(web).map((ask): WrittenAsk => ({ ...ask, query: write(ask.query), body: write(ask.body) }))))
