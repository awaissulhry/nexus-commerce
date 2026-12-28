/**
 * What each route of the server takes, read from its code: a zod schema, the type it gives its body, or the names it reads.
 * The body is followed into our own functions, also the ones that a handler loads itself (`await import('…')`).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import ts from 'typescript'
import { OPEN, type Shape } from './shape'

export interface Route { at: string; method: string; path: string; body: Shape | null }
interface Spot { file: string; node: ts.Node }

const strip = (n: ts.Node): ts.Node => { while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isAwaitExpression(n)) n = n.expression; return n }
const isFn = (n: ts.Node | undefined): n is ts.FunctionLikeDeclaration => !!n && (ts.isArrowFunction(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n))
const visit = (n: ts.Node, f: (n: ts.Node) => void) => { f(n); ts.forEachChild(n, (c) => visit(c, f)) }
const answerOf = (f: ts.FunctionLikeDeclaration): ts.Node | undefined => (f.body && ts.isBlock(f.body) ? f.body.statements.find(ts.isReturnStatement)?.expression : f.body)
const optional = (s: Shape): Shape => ({ ...s, k: Object.fromEntries(Object.entries(s.k ?? {}).map(([k, v]) => [k, { ...v, opt: true }])) })
/** Two things said about one body: every name of both, and the names that must be there of the stricter one. */
const both = (a: Shape | null, b: Shape): Shape => (!a || a.t !== 'object' ? b : b.t !== 'object' ? a : { t: 'object', k: { ...b.k, ...Object.fromEntries(Object.entries(a.k ?? {}).map(([k, v]) => [k, v.t === 'open' && b.k?.[k] ? b.k[k]! : v])) }, rest: a.rest ?? b.rest, strict: a.strict || b.strict })

/** `given`: files made up by a test, in the place of the server. */
export function routeBodies(api: string, shared: string, given?: Readonly<Record<string, string>>): Route[] {
  const read = new Map<string, ts.SourceFile | null>()
  const load = (f: string) => { if (!read.has(f)) read.set(f, given?.[f] !== undefined || existsSync(f) ? ts.createSourceFile(f, given?.[f] ?? readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true) : null); return read.get(f)! }
  const fileOf = (from: string, name: string): string | null => { const b = (name.startsWith('.') ? join(dirname(from), name) : name.startsWith('@nexus/shared') ? join(shared, name.slice(14) || 'index') : '').replace(/\.js$/, ''); return b ? [`${b}.ts`, `${b}/index.ts`].find((f) => given?.[f] !== undefined || existsSync(f)) ?? null : null }
  const loaded = (n: ts.Node) => /import\(\s*['"]([^'"]+)['"]/.exec(n.getText())?.[1]

  /** Where a name comes from, through the imports. `of`: the name before the point (`svc.save`). */
  function find(file: string, name: string, of?: string, deep = 0): Spot | null {
    const s = load(file)
    if (!s || deep > 7) return null
    const next = (module: string, as: string) => { const f = fileOf(file, module); return f ? find(f, as, undefined, deep + 1) : null }
    for (const n of s.statements) {
      if (ts.isImportDeclaration(n) && n.importClause) {
        const named = n.importClause.namedBindings, from = (n.moduleSpecifier as ts.StringLiteral).text
        if (of && named && ts.isNamespaceImport(named) && named.name.text === of) return next(from, name)
        if (!of && named && ts.isNamedImports(named)) for (const e of named.elements) if (e.name.text === name) return next(from, (e.propertyName ?? e.name).text)
      }
      if (of) continue
      if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return { file, node: d }
      if ((ts.isFunctionDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.name?.text === name) return { file, node: n }
      if (ts.isExportDeclaration(n) && n.moduleSpecifier) {
        const from = (n.moduleSpecifier as ts.StringLiteral).text
        if (!n.exportClause) { const x = next(from, name); if (x) return x }
        else if (ts.isNamedExports(n.exportClause)) for (const e of n.exportClause.elements) if (e.name.text === name) return next(from, (e.propertyName ?? e.name).text)
      }
    }
    let hit: Spot | null = null
    visit(s, (n) => {
      if (hit) return
      if (of) { if (((ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) || ts.isFunctionDeclaration(n)) && (n.name as ts.Identifier | undefined)?.text === of) { const m = loaded(n); if (m) hit = next(m, name) } return }
      if (!ts.isVariableDeclaration(n) || !n.initializer) return
      if (ts.isIdentifier(n.name) && n.name.text === name) hit = { file, node: n }
      else if (ts.isObjectBindingPattern(n.name)) { const e = n.name.elements.find((x) => x.name.getText() === name), m = e && loaded(n.initializer); if (e && m) hit = next(m, (e.propertyName ?? e.name).getText()) }
    })
    return hit
  }
  const valueOf = (x: Spot | null): Spot | null => (!x ? null : ts.isVariableDeclaration(x.node) ? (x.node.initializer ? { file: x.file, node: strip(x.node.initializer) } : null) : x)
  function words(node: ts.Node | undefined, file: string): Array<string | number> | null {
    if (!node) return null
    const n = strip(node)
    if (ts.isStringLiteralLike(n)) return [n.text]
    if (ts.isNumericLiteral(n)) return [Number(n.text)]
    if (ts.isArrayLiteralExpression(n)) { const all = n.elements.map((e) => words(ts.isSpreadElement(e) ? e.expression : e, file)); return all.some((x) => !x) ? null : all.flatMap((x) => x!) }
    if (ts.isIdentifier(n)) { const v = valueOf(find(file, n.text)); return v ? words(v.node, v.file) : null }
    return null
  }

  // ── a zod schema ──
  function zod(node: ts.Node | undefined, file: string, deep = 0): Shape {
    if (!node || deep > 16) return OPEN
    const n = strip(node), go = (x: ts.Node | undefined) => zod(x, file, deep + 1)
    if (ts.isIdentifier(n)) { const v = valueOf(find(file, n.text)); return v && !isFn(v.node) ? zod(v.node, v.file, deep + 1) : OPEN }
    if (ts.isPropertyAccessExpression(n)) return n.name.text === 'shape' ? go(n.expression) : ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'shape' ? go(n.expression.expression).k?.[n.name.text] ?? OPEN : OPEN
    if (!ts.isCallExpression(n)) return OPEN
    const e = n.expression, [a, b] = n.arguments
    if (ts.isIdentifier(e)) { const f = valueOf(find(file, e.text)); return f && isFn(f.node) ? zod(answerOf(f.node), f.file, deep + 1) : OPEN }
    if (!ts.isPropertyAccessExpression(e)) return OPEN
    const how = e.name.text
    if (e.expression.getText() === 'z.coerce') return OPEN
    if (e.expression.getText() === 'z') switch (how) {
      case 'object': case 'looseObject': return fields(a, file, deep)
      case 'strictObject': return { ...fields(a, file, deep), strict: true }
      case 'array': return { t: 'list', el: go(a) }
      case 'enum': case 'literal': { const v = words(a, file); return v ? { t: 'words', v } : OPEN }
      case 'union': case 'discriminatedUnion': { const l = strip((how === 'union' ? a : b) ?? n); return ts.isArrayLiteralExpression(l) ? { t: 'any of', of: l.elements.map(go) } : OPEN }
      case 'record': return { t: 'object', k: {}, rest: go(n.arguments[n.arguments.length - 1]) }
      case 'preprocess': return go(b)
      case 'string': case 'number': case 'boolean': return { t: how }
      default: return OPEN
    }
    const s = go(e.expression)
    switch (how) {
      case 'optional': case 'default': case 'nullish': case 'catch': return { ...s, opt: true }
      case 'strict': return { ...s, strict: true }
      case 'passthrough': case 'loose': return { ...s, rest: OPEN }
      case 'array': return { t: 'list', el: s }
      case 'extend': return { ...s, k: { ...s.k, ...fields(a, file, deep).k } }
      case 'merge': case 'and': return { ...s, k: { ...s.k, ...go(a).k } }
      case 'partial': return optional(s)
      case 'pick': case 'omit': { const names = a && ts.isObjectLiteralExpression(strip(a)) ? (strip(a) as ts.ObjectLiteralExpression).properties.map((q) => q.name!.getText()) : []; return { ...s, k: Object.fromEntries(Object.entries(s.k ?? {}).filter(([k]) => names.includes(k) === (how === 'pick'))) } }
      case 'or': return { t: 'any of', of: [s, go(a)] }
      // What a schema makes of its value is not what it takes; every check keeps the kind.
      default: return s
    }
  }
  function fields(node: ts.Node | undefined, file: string, deep: number): Shape {
    const n = node && strip(node)
    if (n && ts.isIdentifier(n)) { const v = valueOf(find(file, n.text)); return v && ts.isObjectLiteralExpression(v.node) ? fields(v.node, v.file, deep + 1) : { t: 'object', k: {}, rest: OPEN } }
    if (!n || !ts.isObjectLiteralExpression(n)) return { t: 'object', k: {}, rest: OPEN }
    const out: Shape = { t: 'object', k: {} }
    for (const q of n.properties) {
      if (ts.isPropertyAssignment(q)) out.k![(q.name as ts.Identifier).text ?? q.name.getText()] = zod(q.initializer, file, deep + 1)
      else if (ts.isShorthandPropertyAssignment(q)) out.k![q.name.text] = zod(q.name, file, deep + 1)
      else if (ts.isSpreadAssignment(q)) { const e = strip(q.expression), s = ts.isObjectLiteralExpression(e) || ts.isIdentifier(e) ? fields(e, file, deep + 1) : zod(e, file, deep + 1); if (s.t === 'object') { Object.assign(out.k!, s.k); if (s.rest) out.rest = OPEN } else out.rest = OPEN }
    }
    return out
  }

  // ── a type ──
  function type(node: ts.Node | undefined, file: string, deep = 0): Shape {
    if (!node || deep > 10) return OPEN
    const go = (x: ts.Node | undefined) => type(x, file, deep + 1)
    if (ts.isParenthesizedTypeNode(node) || ts.isTypeOperatorNode(node)) return go(node.type)
    if (ts.isTypeAliasDeclaration(node)) return go(node.type)
    if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
      const out: Shape = { t: 'object', k: {} }
      if (ts.isInterfaceDeclaration(node)) for (const h of node.heritageClauses ?? []) for (const t of h.types) { const x = find(file, t.expression.getText()), s = x ? type(x.node, x.file, deep + 1) : OPEN; if (s.t === 'object') Object.assign(out.k!, s.k); else out.rest = OPEN }
      for (const m of node.members) if (ts.isPropertySignature(m)) out.k![(m.name as ts.Identifier).text ?? m.name.getText()] = { ...go(m.type), ...(m.questionToken ? { opt: true } : {}) }; else if (ts.isIndexSignatureDeclaration(m)) out.rest = go(m.type)
      return out
    }
    if (ts.isArrayTypeNode(node)) return { t: 'list', el: go(node.elementType) }
    if (ts.isLiteralTypeNode(node)) return ts.isStringLiteral(node.literal) ? { t: 'words', v: [node.literal.text] } : ts.isNumericLiteral(node.literal) ? { t: 'words', v: [Number(node.literal.text)] } : node.literal.kind === ts.SyntaxKind.NullKeyword ? { t: 'null' } : { t: 'boolean' }
    if (ts.isUnionTypeNode(node)) { const all = node.types.filter((x) => x.kind !== ts.SyntaxKind.UndefinedKeyword).map(go).filter((x) => x.t !== 'null'); return all.length && all.every((x) => x.t === 'words') ? { t: 'words', v: all.flatMap((x) => x.v!) } : all.length === 1 ? all[0]! : { t: 'any of', of: all } }
    if (ts.isIntersectionTypeNode(node)) { const all = node.types.map(go); return all.every((x) => x.t === 'object') ? { t: 'object', k: Object.assign({}, ...all.map((x) => x.k)) } : OPEN }
    if (ts.isTypeReferenceNode(node)) {
      const name = node.typeName.getText(), [a, b] = node.typeArguments ?? []
      if (/^(Partial)$/.test(name)) return optional(go(a))
      if (/^(Readonly|NonNullable|Required)$/.test(name)) return go(a)
      if (/^(Array|ReadonlyArray)$/.test(name)) return { t: 'list', el: go(a) }
      if (name === 'Record') return { t: 'object', k: {}, rest: go(b) }
      if (name === 'Pick' || name === 'Omit') { const s = go(a), w = go(b).v ?? []; return { ...s, k: Object.fromEntries(Object.entries(s.k ?? {}).filter(([k]) => w.includes(k) === (name === 'Pick'))) } }
      if (/^z\.(infer|input|output)$/.test(name)) return a && ts.isTypeQueryNode(a) ? zodNamed(a.exprName.getText(), file, deep) : OPEN
      const x = find(file, name)
      return x && (ts.isInterfaceDeclaration(x.node) || ts.isTypeAliasDeclaration(x.node)) ? type(x.node, x.file, deep + 1) : OPEN
    }
    const K = ts.SyntaxKind
    return node.kind === K.StringKeyword ? { t: 'string' } : node.kind === K.NumberKeyword ? { t: 'number' } : node.kind === K.BooleanKeyword ? { t: 'boolean' } : OPEN
  }
  const zodNamed = (name: string, file: string, deep: number): Shape => { const v = valueOf(find(file, name)); return v ? zod(v.node, v.file, deep + 1) : OPEN }

  // ── what a function reads of its body ──
  /** `start`: the name of the body; null: the `body` of the request. */
  function reads(fn: ts.Node, file: string, start: string | null, deep = 0): Shape | null {
    const names = new Set(start ? [start] : [])
    let got: Shape | null = null
    const say = (s: Shape | null) => { if (s && s.t !== 'open') got = both(got, s) }
    const isBody = (x: ts.Node): boolean => { const n = strip(x); return ts.isBinaryExpression(n) ? isBody(n.left) : ts.isPropertyAccessExpression(n) ? !start && n.name.text === 'body' && /^(request|req|r|_?req\w*)$/.test(strip(n.expression).getText()) : ts.isCallExpression(n) ? !start && /body/i.test(n.expression.getText()) && n.arguments.some((a) => /^(request|req)$/.test(a.getText())) : ts.isIdentifier(n) && names.has(n.text) }
    const casts = (x: ts.Node): void => { if (ts.isAsExpression(x)) { say(type(x.type, file)); casts(x.expression) } else if (ts.isParenthesizedExpression(x)) casts(x.expression); else if (ts.isBinaryExpression(x)) casts(x.left) }
    const name = (k: string) => say({ t: 'object', k: { [k]: { ...OPEN, opt: true } } })
    const look = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && n.initializer && isBody(n.initializer)) {
        casts(n.initializer); if (n.type) say(type(n.type, file))
        if (ts.isIdentifier(n.name)) names.add(n.name.text)
        else if (ts.isObjectBindingPattern(n.name)) for (const e of n.name.elements) if (e.dotDotDotToken) names.add(e.name.getText()); else name((e.propertyName ?? e.name).getText())
      }
      if (ts.isPropertyAccessExpression(n) && isBody(n.expression) && !(ts.isCallExpression(n.parent) && n.parent.expression === n)) name(n.name.text)
      if (ts.isElementAccessExpression(n) && isBody(n.expression) && ts.isStringLiteralLike(n.argumentExpression)) name(n.argumentExpression.text)
      if (!ts.isCallExpression(n)) return
      const at = n.arguments.findIndex((a) => isBody(a)), e = n.expression
      if (at < 0) return
      if (ts.isPropertyAccessExpression(e) && /^(safeParse|parse)(Async)?$/.test(e.name.text)) { say(zod(e.expression, file)); return }
      // answer(reply, SCHEMA, request.body, …)
      for (const a of n.arguments) if (!isBody(a)) { const s = zod(a, file); if (s.t === 'object' || s.t === 'any of') { say(s); return } }
      casts(n.arguments[at]!)
      const f = valueOf(ts.isIdentifier(e) ? find(file, e.text) : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) ? find(file, e.name.text, e.expression.text) : null), p = f && isFn(f.node) ? f.node.parameters[at] : undefined
      if (!f || !p || !isFn(f.node) || !f.node.body) return
      const says = p.type ? type(p.type, f.file) : OPEN
      if (says.t !== 'open' && !says.rest) say(says); else if (ts.isIdentifier(p.name) && deep < 3) say(reads(f.node.body, f.file, p.name.text, deep + 1)); else if (ts.isObjectBindingPattern(p.name)) for (const q of p.name.elements) name((q.propertyName ?? q.name).getText())
    }
    // Twice: a name can be read above the place where it is made.
    visit(fn, look); visit(fn, look)
    return got
  }

  // ── the tools of Claude that a route asks for ("ask('set-ads-brain')") ──
  const tools = new Map<string, Shape>(), toolDir = join(api, 'services/agents/tools')
  const toolFiles = given ? [] : readdirSync(toolDir).filter((f) => f.endsWith('.ts') && !f.includes('.test.')).map((f) => join(toolDir, f))
  function tool(name: string): Shape | null {
    if (!tools.size) for (const f of toolFiles) { if (!/input:/.test(readFileSync(f, 'utf8'))) continue; visit(load(f)!, (n) => { if (!ts.isObjectLiteralExpression(n)) return; const q = (k: string) => { const x = n.properties.find((y) => ts.isPropertyAssignment(y) && y.name.getText() === k); return x && ts.isPropertyAssignment(x) ? x.initializer : undefined }, as = words(q('name'), f), input = q('input'); if (as?.length === 1 && input) tools.set(String(as[0]), zod(input, f)) }) }
    const s = tools.get(name)
    // The route itself takes these two; every other name that the tool does not know is dropped in silence.
    return s ? { ...s, strict: false, k: { ...s.k, approve: { t: 'boolean', opt: true }, code: { t: 'string', opt: true } } } : null
  }

  const out: Route[] = [], folder = join(api, 'routes'), files = given ? Object.keys(given).filter((f) => f.startsWith(folder)) : readdirSync(folder).filter((f) => f.endsWith('.ts') && !f.includes('.test.')).map((f) => join(folder, f))
  for (const file of files) {
    const s = load(file)!
    const text = (x: ts.Node): string | null => { const n = strip(x); if (ts.isStringLiteralLike(n)) return n.text; if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((q) => (text(q.expression) ?? ':x') + q.literal.text).join(''); if (ts.isIdentifier(n)) { const v = valueOf(find(file, n.text)); return v ? text(v.node) : null } return null }
    visit(s, (n) => {
      if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || !/^(post|put|patch|delete)$/.test(n.expression.name.text) || n.arguments.length < 2) return
      const path = text(n.arguments[0]!)
      if (!path?.startsWith('/')) return
      let h: Spot = { file, node: strip(n.arguments[n.arguments.length - 1]!) }
      if (ts.isIdentifier(h.node)) h = valueOf(find(file, h.node.text)) ?? h
      const generic = n.typeArguments?.[0] ? type(n.typeArguments[0], file).k?.Body : undefined
      let body = reads(h.node, h.file, null)
      // handle(SCHEMA, 'body', (body) => …), ask('a-tool')
      if (!body && ts.isCallExpression(h.node)) { const as = words(h.node.arguments[0], file), t = as?.length === 1 ? tool(String(as[0])) : null; body = t ?? h.node.arguments.map((a) => zod(a, file)).find((x) => x.t === 'object' || x.t === 'any of') ?? null }
      if (generic && generic.t !== 'open') body = body ? both(body, generic) : generic
      out.push({ at: `${relative(api, file)}:${s.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, method: n.expression.name.text.toUpperCase(), path: `/api${path}`, body })
    })
  }
  return out
}
