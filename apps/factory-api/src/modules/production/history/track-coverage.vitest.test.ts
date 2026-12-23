import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * S5 N26 (the lead's condition): every write of DispatchAssignment, OrderTeam and BasketMove — who holds a basket, which team has an
 * order, where a basket was moved — sits next to a `trackActs(` call (history/track.ts), so no hand act escapes the office's history.
 * "Next to": the write's top-level function calls trackActs itself, or a top-level function of the same file that calls trackActs
 * calls it (one hop: a helper of the command, e.g. dispatch/moves.ts applyPlan inside moveWork). Raw SQL writing those tables counts
 * too. A write that is not a hand act stays on the list below, with its reason; a file on the list that no longer writes fails too
 * (the list never keeps a stale pass).
 */

const SRC = fileURLToPath(new URL('../../..', import.meta.url))
const MODELS = ['dispatchAssignment', 'orderTeam', 'basketMove'] as const
const WRITES = ['create', 'createMany', 'update', 'updateMany', 'delete', 'deleteMany', 'upsert'] as const
const RAW = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"(DispatchAssignment|OrderTeam|BasketMove)"/i

/** Writes that are not a hand act on a basket or an order's teams (file → reason). */
const NOT_A_HAND_ACT: Readonly<Record<string, string>> = {
  'modules/production/print-start/start.ts': 'the print shares the order’s baskets among its teams (OrderTeam.bundleIds): no person and no team changes hands',
  'modules/production/print-start/take-back.ts': 'the print taken back: the baskets it had made are void and leave the teams’ lists (OrderTeam.bundleIds), as start.ts put them there: no person and no team changes hands',
  'modules/production/baskets/parted.ts': 'a part split off a basket takes over the moves of its basket as they were made: a copy, each act wrote its history when it was done',
  'modules/production/baskets/second-done.ts': 'a worker’s own Done moves the basket on (FORWARD): the scan is the record (session-5 plan § 6, not a hand act)',
}

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'generated' ? [] : sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.d.ts') ? [path] : []
  })
}

interface TopFunction {
  readonly name: string
  readonly text: string
}

/** The module-level functions of a file (declarations, and `const x = (…) =>` / `function`). */
function topFunctions(file: ts.SourceFile): TopFunction[] {
  const out: TopFunction[] = []
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) out.push({ name: statement.name.text, text: statement.getText(file) })
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) out.push({ name: declaration.name.text, text: declaration.getText(file) })
      }
    }
  }
  return out
}

/** The writes of a file: each with the module-level function it sits in (null: at module level). */
function writesOf(path: string): { readonly what: string; readonly line: number; readonly inFunction: string | null }[] {
  const text = readFileSync(path, 'utf8')
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const tops = file.statements
  const enclosing = (node: ts.Node): string | null => {
    const top = tops.find((statement) => statement.pos <= node.pos && node.end <= statement.end)
    if (!top) return null
    if (ts.isFunctionDeclaration(top) && top.name) return top.name.text
    if (ts.isVariableStatement(top)) {
      const declaration = top.declarationList.declarations.find((entry) => entry.pos <= node.pos && node.end <= entry.end)
      return declaration && ts.isIdentifier(declaration.name) ? declaration.name.text : null
    }
    return null
  }
  const found: { what: string; line: number; inFunction: string | null }[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && (WRITES as readonly string[]).includes(node.name.text) && ts.isPropertyAccessExpression(node.expression) && (MODELS as readonly string[]).includes(node.expression.name.text) && ts.isCallExpression(node.parent) && node.parent.expression === node) {
      found.push({ what: `${node.expression.name.text}.${node.name.text}`, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, inFunction: enclosing(node) })
    }
    if ((ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node) || ts.isStringLiteral(node)) && RAW.test(node.getText(file))) {
      found.push({ what: 'raw SQL', line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, inFunction: enclosing(node) })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/** Whether the function calls trackActs, or one of the file's functions that calls trackActs calls it (one hop). */
function tracked(path: string, name: string | null): boolean {
  if (name === null) return false
  const text = readFileSync(path, 'utf8')
  const functions = topFunctions(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true))
  const own = functions.find((entry) => entry.name === name)
  if (own && own.text.includes('trackActs(')) return true
  const call = new RegExp(`\\b${name}\\(`)
  return functions.some((entry) => entry.name !== name && entry.text.includes('trackActs(') && call.test(entry.text))
}

describe('every hand act on a basket writes its history (S5 N26)', () => {
  const files = sourceFiles(SRC).map((path) => ({ path, key: relative(SRC, path).split(sep).join('/') }))
  const writing = files.map((file) => ({ ...file, writes: writesOf(file.path) })).filter((file) => file.writes.length > 0)

  it('finds the writes it guards (the guard reads the code it should)', () => {
    const keys = writing.map((file) => file.key)
    for (const expected of ['modules/production/dispatch/assignments.ts', 'modules/production/dispatch/take-back.ts', 'modules/production/dispatch/moves.ts', 'modules/production/baskets/help-take.ts', 'modules/production/baskets/moves.ts', 'modules/production/order-teams/write.ts', 'modules/production/structures/handlers.ts', 'modules/production/structures/replan.ts', 'modules/people/units/merge.ts']) {
      expect(keys, expected).toContain(expected)
    }
  })

  it('each write of DispatchAssignment, OrderTeam or BasketMove sits next to a trackActs call', () => {
    const missing = writing
      .filter((file) => !(file.key in NOT_A_HAND_ACT))
      .flatMap((file) => file.writes.filter((write) => !tracked(file.path, write.inFunction)).map((write) => `${file.key}:${write.line} ${write.what} in ${write.inFunction ?? '(module level)'}`))
    expect(missing).toEqual([])
  })

  it('the take over (an OperationScan) writes its history too', () => {
    expect(readFileSync(join(SRC, 'modules/production/terminal/timing.ts'), 'utf8')).toMatch(/act: 'TAKEN_OVER'/)
  })

  it('the list of writes that are not hand acts holds no stale file', () => {
    for (const key of Object.keys(NOT_A_HAND_ACT)) expect(writing.map((file) => file.key), key).toContain(key)
  })
})
