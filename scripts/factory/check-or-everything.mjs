#!/usr/bin/env node
/**
 * A wall never stands as a bare entry of an `OR: [ … ]`.
 *
 * The filter of a person's reach (scopeWhere, styleBrandWhere, styleWall, …) is `{}` for who reaches everything, and Prisma leaves an empty object
 * inside an OR out: `OR: [{}, X]` finds only X. So who sees everything would see less. Use `anyOf([...])` (factory-domain core/permissions): it
 * answers `{}` when one of its parts is everything. Found twice on 23 December: the price lists of a person with two roles, the brands of a filter.
 *
 * Read from the code itself (the TypeScript parser), in every file of the API that is not a test: an entry of an OR array that is a call of a
 * function whose name ends in Where or Wall, or a written `{}`, also behind `as …` and in either half of `a ? b : c`; and a name that the same
 * file gave to such a call (`const reach = scopeWhere(…)`).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SOURCE = join(ROOT, 'apps/factory-api/src')

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]))
const isSource = (file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('.d.ts')

/** The bare entries of one OR array, unwrapped. */
function bare(node) {
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node)) return bare(node.expression)
  if (ts.isConditionalExpression(node)) return [...bare(node.whenTrue), ...bare(node.whenFalse)]
  return [node]
}

function trap(node, kept = new Map()) {
  if (ts.isIdentifier(node)) return kept.get(node.text) ?? null
  if (ts.isObjectLiteralExpression(node)) return node.properties.length === 0 ? 'an empty object' : null
  if (!ts.isCallExpression(node)) return null
  const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ts.isIdentifier(node.expression) ? node.expression.text : ''
  return /(Where|Wall)$/.test(callee) ? `${callee}(…)` : null
}

export function trapsIn(name, text) {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
  const found = []
  const kept = new Map()
  const learn = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const what = bare(node.initializer).map((part) => (ts.isCallExpression(part) ? trap(part) : null)).find(Boolean)
      if (what) kept.set(node.name.text, `${node.name.text} = ${what}`)
    }
    ts.forEachChild(node, learn)
  }
  learn(source)
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'OR' && ts.isArrayLiteralExpression(node.initializer)) {
      for (const entry of node.initializer.elements.flatMap(bare)) {
        const what = trap(entry, kept)
        if (what) found.push({ line: source.getLineAndCharacterOfPosition(entry.getStart(source)).line + 1, what })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

// The guard proves itself first: the trap in its shapes is found, and what is no trap is not.
const proof = trapsIn('proof.ts', 'const a = { OR: [scopeWhere(x) as T, { b: 1 }] }\nconst b = { OR: [y ? {} : { c: 1 }, z] }\nconst c = { OR: [{ order: { is: orderWall(x) } }, { d: null }] }\nconst d = anyOf([styleWall(x), { e: 1 }])\nconst reach = scopeWhere(x) as T\nconst e = { OR: [{ f: 1 }, reach] }')
if (JSON.stringify(proof.map((entry) => entry.line)) !== '[1,2,6]') {
  console.error(`check-or-everything: the guard does not see its own examples: ${JSON.stringify(proof)}`)
  process.exit(1)
}

const read = files(SOURCE).filter(isSource).map((file) => [file, readFileSync(file, 'utf8')]).filter(([, text]) => text.includes('OR: ['))
const failures = read.flatMap(([file, text]) => trapsIn(file, text).map(({ line, what }) => `${relative(ROOT, file)}:${line}  ${what} is a bare entry of an OR: use anyOf([...])`))
if (failures.length > 0) {
  console.error(`check-or-everything: ${failures.length} place(s) where who reaches everything would find less:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log(`check-or-everything: ${read.length} files with an OR, no wall stands bare in one`)
