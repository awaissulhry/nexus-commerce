import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * A part of the design system that has words of its own (a prop `labels`) speaks English when nobody gives it others. So every page draws it
 * with the words of its reader: it takes the part from `lib/i18n/ds-parts` (there the words are filled in), or it gives `labels`
 * (`useDsWords()` works on every page; `useDsLabels()` only where the page loads the list `ds-words`: elsewhere a raw name would stand there).
 */
const SRC = fileURLToPath(new URL('../..', import.meta.url))
const UI = join(SRC, '../../../packages/ui/src')
/** Drawn without words, and right so. */
const NEEDS_NONE: Readonly<Record<string, string>> = {
  'Listbox lib/zoned-moment/DateTimeField.tsx': 'the hours of a day: the list is never empty, and its placeholder is given',
}

function sourcesIn(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') sourcesIn(path, found)
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name)) found.push(path)
  }
  return found
}
const parsed = (path: string, text: string) => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

/** The optional prop `labels` in a type, when it has one. */
function labelsIn(node: ts.Node): ts.PropertySignature | null {
  if (ts.isPropertySignature(node) && node.name.getText() === 'labels') return node.questionToken ? node : null
  return ts.forEachChild(node, labelsIn) ?? null
}

/** The parts of the design system that take words and do not ask for them. */
function speakingParts(): Set<string> {
  const parts = new Set<string>()
  for (const path of sourcesIn(UI)) {
    const text = readFileSync(path, 'utf8')
    if (!/labels\?:/.test(text)) continue
    const file = parsed(path, text)
    const types = file.statements.filter((node) => (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && labelsIn(node)).map((node) => (node as ts.InterfaceDeclaration).name.text)
    const speaks = (node: ts.Node | undefined) => node !== undefined && (labelsIn(node) !== null || types.some((name) => new RegExp(`\\b${name}\\b`).test(node.getText())))
    const take = (name: string, says: boolean) => void (says && /^[A-Z]/.test(name) && parts.add(name))
    const look = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) && node.name) take(node.name.text, speaks(node.parameters[0]))
      if (ts.isVariableDeclaration(node) && node.initializer) {
        let made: ts.Node | undefined = node.initializer
        while (made && ts.isCallExpression(made)) {
          take(node.name.getText(), made.typeArguments?.some(speaks) ?? false)
          made = made.arguments[0]
        }
        if (made && (ts.isArrowFunction(made) || ts.isFunctionExpression(made))) take(node.name.getText(), speaks(made.parameters[0]))
      }
      ts.forEachChild(node, look)
    }
    look(file)
  }
  return parts
}

/** Where a page draws such a part without giving it words. */
function silentPlaces(parts: ReadonlySet<string>): string[] {
  const places = new Set<string>()
  for (const path of sourcesIn(SRC)) {
    const text = readFileSync(path, 'utf8')
    if (!text.includes('@nexus/ui')) continue
    const file = parsed(path, text)
    const from = new Map<string, string>()
    for (const node of file.statements)
      if (ts.isImportDeclaration(node) && (node.moduleSpecifier as ts.StringLiteral).text.startsWith('@nexus/ui') && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings))
        for (const one of node.importClause.namedBindings.elements) from.set(one.name.text, (one.propertyName ?? one.name).text)
    const look = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const name = from.get(node.tagName.getText())
        const given = node.attributes.properties.some((prop) => ts.isJsxSpreadAttribute(prop) || prop.name.getText() === 'labels')
        if (name && parts.has(name) && !given) places.add(`${name} ${relative(SRC, path)}`)
      }
      ts.forEachChild(node, look)
    }
    look(file)
  }
  return [...places].sort()
}

describe('the parts of the design system', () => {
  it('speak the reader’s language on every page', { timeout: 120_000 }, () => {
    const parts = speakingParts()
    expect(parts.size).toBeGreaterThan(80)
    expect([...parts]).toEqual(expect.arrayContaining(['SelectableCard', 'Textarea', 'DateField', 'PdfViewer', 'EndState']))
    expect(silentPlaces(parts)).toEqual(Object.keys(NEEDS_NONE))
  })
})
