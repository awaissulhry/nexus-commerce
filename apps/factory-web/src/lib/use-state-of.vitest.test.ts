import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { heldAfter, heldFor } from './use-state-of'

describe('a tick or a reason belongs to the thing it was given for', () => {
  it('another thing starts anew, in the same drawing; the same thing keeps what was typed', () => {
    const typed = { of: ['a', true], value: 'made-up reason' }
    expect(heldFor(typed, ['a', true], '')).toBe(typed)
    expect(heldFor(typed, ['b', true], '')).toEqual({ of: ['b', true], value: '' })
    expect(heldFor(typed, ['a'], '')).toEqual({ of: ['a'], value: '' })
  })

  it('a change is kept for its own thing only: a late one for the thing before is dropped', () => {
    const now = { of: ['b'], value: 1 }
    expect(heldAfter(now, ['b'], (value) => value + 1)).toEqual({ of: ['b'], value: 2 })
    expect(heldAfter(now, ['a'], 9)).toBe(now)
  })

  it('no window empties its text after it is drawn: the next one would show it for a moment', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
    // An effect that does nothing but empty what somebody typed, when the window opens or its thing changes.
    const empties = (body: string): boolean => {
      const lines = body.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('//'))
      return lines.some((line) => /^(if \(open\) )?set\w+\(''\)/.test(line)) && lines.every((line) => /^((if \(open\) )?set\w+\(.*\)( \/\/.*)?|if \(!open\) return)$/.test(line))
    }
    const late = files.filter((file) => [...readFileSync(join(root, file), 'utf8').matchAll(/useEffect\(\(\) => (?:\{([^{}]*)\}|(set\w+\(''\))), \[/g)].some((found) => empties(found[1] ?? found[2] ?? '')))
    expect(late).toEqual([])
    expect(empties("\n    if (!open) return\n    setStep(null)\n    setReason('')\n  ")).toBe(true)
    expect(empties("\n    if (!wrongCode) return\n    setCode('')\n  ")).toBe(false)
  })

  it('a remembered callback that changes such a state names the same thing in its dependencies: else it speaks for the thing before', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
    const late = files.flatMap((file) => {
      const source = readFileSync(join(root, file), 'utf8')
      return source.includes('useStateOf') ? speaksForBefore(source).map((name) => `${file}: ${name}`) : []
    })
    expect(late).toEqual([])
    const read = (deps: string, body = 'setDialog(null)') => speaksForBefore(`function Page() { const [dialog, setDialog] = useStateOf<string | null>([openId, target], null); const close = () => setDialog(null); const ask = useCallback(() => { ${body} }, [${deps}]) }`)
    expect(read('api')).toEqual(['setDialog without openId, target'])
    expect(read('api, openId')).toEqual(['setDialog without target'])
    expect(read('api, openId, target')).toEqual([])
    // A helper of the drawing that changes it counts too, unless the callback is made anew with it.
    expect(read('api', 'close()')).toEqual(['setDialog without openId, target'])
    expect(read('api, close', 'close()')).toEqual([])
  })
})

/** The changes of a `useStateOf` state in a useCallback, useMemo or useEffect whose dependencies do not name the thing it belongs to. */
function speaksForBefore(source: string): string[] {
  const file = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const nameOf = (node: ts.Expression) => (ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : '')
  const within = (node: ts.Node, visit: (inner: ts.Node) => void) => {
    visit(node)
    ts.forEachChild(node, (inner) => within(inner, visit))
  }
  const scopes: ts.Block[] = []
  within(file, (node) => {
    if (ts.isBlock(node) && node.statements.some((entry) => ts.isVariableStatement(entry) && entry.getText().includes('useStateOf'))) scopes.push(node)
  })
  for (const scope of scopes) {
    // What each name of the drawing changes: a setter itself, and a plain function that uses one.
    const things = new Map<string, string>()
    const changes = new Map<string, Set<string>>()
    const declared = scope.statements.flatMap((entry) => (ts.isVariableStatement(entry) ? [...entry.declarationList.declarations] : []))
    for (const { name, initializer } of declared) {
      if (!initializer || !ts.isCallExpression(initializer) || nameOf(initializer.expression) !== 'useStateOf' || !ts.isArrayBindingPattern(name)) continue
      const setter = name.elements[1]
      if (!setter || !ts.isBindingElement(setter)) continue
      const of = initializer.arguments[0]!
      things.set(setter.name.getText(), ts.isArrayLiteralExpression(of) ? of.elements.map((part) => part.getText()).join(', ') : of.getText())
      changes.set(setter.name.getText(), new Set([setter.name.getText()]))
    }
    const usedIn = (node: ts.Node, but: readonly string[] = []) => {
      const used = new Set<string>()
      within(node, (inner) => {
        if (ts.isIdentifier(inner) && !but.includes(inner.text)) for (const setter of changes.get(inner.text) ?? []) used.add(setter)
      })
      return used
    }
    const plain = [
      ...declared.flatMap(({ name, initializer }) => (initializer && ts.isIdentifier(name) && ts.isArrowFunction(initializer) ? [[name.text, initializer] as const] : [])),
      ...scope.statements.flatMap((entry) => (ts.isFunctionDeclaration(entry) && entry.name ? [[entry.name.text, entry] as const] : [])),
    ]
    for (let more = true; more; ) {
      more = false
      for (const [name, body] of plain) {
        const used = usedIn(body)
        if (used.size > (changes.get(name)?.size ?? 0)) {
          changes.set(name, used)
          more = true
        }
      }
    }
    within(scope, (node) => {
      if (!ts.isCallExpression(node) || !['useCallback', 'useMemo', 'useEffect'].includes(nameOf(node.expression))) return
      const [body, list] = node.arguments
      if (!body || !list || !ts.isArrayLiteralExpression(list)) return
      const deps = list.elements.map((part) => part.getText())
      for (const setter of usedIn(body, deps)) {
        const missing = things.get(setter)!.split(', ').filter((part) => !deps.includes(part))
        if (missing.length > 0) found.push(`${setter} without ${missing.join(', ')}`)
      }
    })
  }
  return [...new Set(found)]
}
