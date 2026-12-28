/**
 * Every write of the ads pages, read from their code by the compiler: its method, its address, and what its body holds.
 * A write often goes through a function of ours (`call('POST', path, body)`). Then the place that calls it counts, with the
 * address and the body that it gives: a new page is found by itself, and nobody keeps a list.
 */
import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { OPEN, type Shape } from './shape'

export interface Write { at: string; method: string; path: string; body: Shape | null; /** It looks like a request (`{ path, body }`), and is one only when there is such a route. */ maybe?: true }
/** A write as a function has it: parts of it can still be what its caller gives. */
interface Draft { method: string; path: string; body: Body; maybe?: true }
type Body = { shape: Shape; from: string[] } | null

/** "a‖b": one of them, as the page decides. In the middle of an address it makes two whole ones. */
const cross = (parts: readonly string[]): string => [...new Set(parts.reduce<string[]>((all, p) => all.flatMap((a) => p.split('‖').map((b) => a + b)).slice(0, 12), ['']))].join('‖')
const VERB = /^(POST|PUT|PATCH|DELETE)$/, HOLE = /⟨[^⟩]*⟩/, HOLES = /⟨([^⟩]*)⟩/g
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : dir !== __dirname && /\.tsx?$/.test(e.name) && !/\.test\.|\.d\.ts$/.test(e.name) ? [join(dir, e.name)] : []))

/** `given`: files made up by a test, in the place of the pages. */
export function webWrites(web: string, folder: string, given?: Readonly<Record<string, string>>): { writes: Write[]; unread: string[] } {
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(web, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, web)
  const options: ts.CompilerOptions = { ...config.options, noEmit: true, incremental: false, skipLibCheck: true, ...(given ? { types: [] } : {}) }, host = ts.createCompilerHost(options, true)
  if (given) {
    const { getSourceFile, fileExists, readFile } = host
    host.getSourceFile = (f, ...more) => (given[f] !== undefined ? ts.createSourceFile(f, given[f]!, ts.ScriptTarget.Latest, true) : getSourceFile.call(host, f, ...more))
    host.fileExists = (f) => given[f] !== undefined || fileExists.call(host, f)
    host.readFile = (f) => given[f] ?? readFile.call(host, f)
  }
  const roots = given ? Object.keys(given) : files(folder), program = ts.createProgram(roots, options, host), of = program.getTypeChecker(), sources = roots.map((f) => program.getSourceFile(f)!)

  // ── who is who ──
  const names = new Map<ts.Node, string>(), idOf = (n: ts.Node) => { if (!names.has(n)) names.set(n, String(names.size)); return names.get(n)! }
  const declared = (n: ts.Node): ts.Declaration | undefined => { let s = ts.isShorthandPropertyAssignment(n.parent) ? of.getShorthandAssignmentValueSymbol(n.parent) : of.getSymbolAtLocation(n); if (s && s.flags & ts.SymbolFlags.Alias) s = of.getAliasedSymbol(s); return s?.valueDeclaration ?? s?.declarations?.[0] }
  const bare = (n: ts.Expression): ts.Expression => { while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n)) n = n.expression; return n }
  const isFn = (n: ts.Node | undefined): n is ts.FunctionLikeDeclaration => !!n && (ts.isArrowFunction(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n))
  /** The one function that has a type of its own name ("const post: Post = …"): a caller that got it as an argument means that one. */
  const typed = new Map<string, ts.FunctionLikeDeclaration | null>()
  const visit = (n: ts.Node, f: (n: ts.Node) => void) => { f(n); ts.forEachChild(n, (c) => visit(c, f)) }
  for (const s of sources) visit(s, (n) => { if (ts.isVariableDeclaration(n) && n.type && ts.isTypeReferenceNode(n.type) && n.initializer && isFn(bare(n.initializer))) { const k = n.type.typeName.getText(); typed.set(k, typed.has(k) ? null : (bare(n.initializer) as ts.ArrowFunction)) } })
  function functionOf(call: ts.CallExpression): ts.FunctionLikeDeclaration | null {
    const d = declared(ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression)
    if (!d) return null
    if (isFn(d)) return d
    if (ts.isParameter(d) || ts.isPropertySignature(d) || ts.isBindingElement(d)) { const t = 'type' in d && d.type && ts.isTypeReferenceNode(d.type) ? d.type.typeName.getText() : of.getTypeAtLocation(d).aliasSymbol?.name; return (t && typed.get(t)) || null }
    const init = (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) && d.initializer ? bare(d.initializer) : undefined
    // const run = useCallback((path) => …, [])
    return isFn(init) ? init : init && ts.isCallExpression(init) && isFn(init.arguments[0]) ? (init.arguments[0] as ts.ArrowFunction) : null
  }
  const paramOf = (n: ts.Node): { id: string; own: ts.FunctionLikeDeclaration } | null => { for (let p: ts.Node = n; p; p = p.parent) if (ts.isParameter(p)) return isFn(p.parent) ? { id: idOf(n), own: p.parent } : null; else if (!ts.isBindingElement(p) && !ts.isObjectBindingPattern(p)) return null; return null }

  // ── an address as text; "⟨…⟩" is what a caller gives, ":x" a value of the page ──
  function text(node: ts.Expression | undefined, args = new Map<string, string>(), deep = 0): string {
    if (!node || deep > 12) return ':x'
    const n = bare(node), go = (x: ts.Expression) => text(x, args, deep + 1)
    if (ts.isStringLiteralLike(n)) return n.text
    if (ts.isTemplateExpression(n)) return cross([n.head.text, ...n.templateSpans.flatMap((s) => [go(s.expression), s.literal.text])])
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) return cross([go(n.left), go(n.right)])
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return go(n.right)
    if (ts.isConditionalExpression(n)) { const a = go(n.whenTrue), b = go(n.whenFalse); return a === b ? a : `${a}‖${b}` }
    if (ts.isElementAccessExpression(n) || ts.isPropertyAccessExpression(n)) {
      // PATH[level]: one of the values of a table that stands there
      const d = ts.isIdentifier(bare(n.expression)) ? declared(bare(n.expression)) : undefined, table = d && ts.isVariableDeclaration(d) && d.initializer ? bare(d.initializer) : undefined
      if (!table || !ts.isObjectLiteralExpression(table)) return ':x'
      if (ts.isPropertyAccessExpression(n)) { const v = part(table, n.name.text); return v ? go(v) : ':x' }
      const all = table.properties.map((q) => (ts.isPropertyAssignment(q) && ts.isStringLiteralLike(bare(q.initializer)) ? (bare(q.initializer) as ts.StringLiteral).text : null))
      return all.length && all.every((x) => x !== null) ? [...new Set(all)].join('‖') : ':x'
    }
    if (ts.isIdentifier(n)) {
      const d = declared(n)
      if (!d) return ':x'
      const p = paramOf(d)
      if (p) return args.get(p.id) ?? `⟨${p.id}⟩`
      return ts.isVariableDeclaration(d) && d.initializer && ts.isIdentifier(d.name) ? go(d.initializer) : ':x'
    }
    if (ts.isCallExpression(n)) {
      if (/^(encodeURIComponent|String)$/.test(n.expression.getText())) return ':x'
      if (n.expression.getText() === 'getBackendUrl') return ''
      const f = functionOf(n), out = f?.body && (ts.isBlock(f.body) ? f.body.statements.find(ts.isReturnStatement)?.expression : f.body)
      if (!f || !out) return ':x'
      return text(out, new Map([...args, ...given2(f, n, args, deep)]), deep + 1)
    }
    return ':x'
  }
  /** What a call gives for each parameter, as text. */
  function given2(f: ts.FunctionLikeDeclaration, call: ts.CallExpression, args: Map<string, string>, deep: number): Array<[string, string]> {
    return f.parameters.flatMap((p, i): Array<[string, string]> => {
      const a = call.arguments[i], from = a && bare(a)
      if (ts.isObjectBindingPattern(p.name)) return p.name.elements.map((e) => { const q = from && ts.isObjectLiteralExpression(from) ? part(from, (e.propertyName ?? e.name).getText()) : undefined; return [idOf(e), q ? text(q, args, deep + 1) : ':x'] })
      return [[idOf(p), a ? (isText(a) ? text(a, args, deep + 1) : ':x') : p.initializer ? text(p.initializer, args, deep + 1) : ':x']]
    })
  }
  const part = (o: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined => { const q = o.properties.find((x) => x.name?.getText() === name); return q && ts.isPropertyAssignment(q) ? q.initializer : q && ts.isShorthandPropertyAssignment(q) ? q.name : undefined }
  const isText = (n: ts.Expression): boolean => { const t = of.getTypeAtLocation(n); return (t.isUnion() ? t.types : [t]).every((x) => x.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) && !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) }

  // ── a body ──
  const NONE = ts.TypeFlags.Undefined | ts.TypeFlags.Null
  /** { kind: 'ACOS' }: that very word, where the type says only "a text". */
  const fixed = (q: ts.Symbol): Shape | null => { const d = q.valueDeclaration, v = d && ts.isPropertyAssignment(d) ? bare(d.initializer) : undefined; return v && ts.isStringLiteralLike(v) ? { t: 'words', v: [v.text] } : null }
  function shapeOf(t: ts.Type, at: ts.Node, deep = 0): Shape {
    if (t.isUnion()) {
      const nul = t.types.some((x) => x.flags & ts.TypeFlags.Null), some = t.types.filter((x) => !(x.flags & NONE)), yes = some.filter((x) => x.flags & ts.TypeFlags.BooleanLiteral), v: ts.Type[] = some.filter((x) => x.isLiteral())
      const all = [...(yes.length ? [{ t: 'boolean' }] : []), ...(v.length ? [{ t: 'words', v: v.map((x) => (x as unknown as ts.LiteralType).value as string) }] : []), ...some.filter((x) => !yes.includes(x) && !v.includes(x)).map((x) => shapeOf(x, at, deep))]
      return { ...(all.length === 1 ? all[0]! : { t: 'any of', of: all }), ...(nul ? { nul } : {}) }
    }
    if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return OPEN
    if (t.flags & ts.TypeFlags.BooleanLike) return { t: 'boolean' }
    if (t.isLiteral()) return { t: 'words', v: [t.value as string] }
    if (!(t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return t.flags & ts.TypeFlags.StringLike ? { t: 'string' } : t.flags & ts.TypeFlags.NumberLike ? { t: 'number' } : OPEN
    if (of.isArrayType(t) || of.isTupleType(t)) { const el = of.getTypeArguments(t as ts.TypeReference)[0]; return { t: 'list', el: el ? shapeOf(el, at, deep + 1) : OPEN } }
    if (deep > 6 || t.getCallSignatures().length || (t.isClassOrInterface() && t.symbol.name === 'FormData') || t.symbol?.name === 'FormData') return OPEN
    const free = t.getStringIndexType(), k = Object.fromEntries(t.getProperties().map((q) => [q.name, { ...(fixed(q) ?? shapeOf(of.getTypeOfSymbolAtLocation(q, q.valueDeclaration ?? at), at, deep + 1)), ...(q.flags & ts.SymbolFlags.Optional ? { opt: true } : {}) }]))
    return { t: 'object', k, ...(free ? { rest: shapeOf(free, at, deep + 1) } : {}) }
  }
  function bodyOf(node: ts.Expression | undefined, deep = 0): Body {
    if (!node || deep > 6) return null
    const n = bare(node)
    if (ts.isCallExpression(n) && n.expression.getText() === 'JSON.stringify') return bodyOf(n.arguments[0], deep + 1)
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return bodyOf(n.left, deep + 1)
    if (ts.isConditionalExpression(n)) { const a = bodyOf(n.whenTrue, deep + 1), b = bodyOf(n.whenFalse, deep + 1); return !a || !b ? a ?? b : { shape: { t: 'any of', of: [a.shape, b.shape] }, from: [...a.from, ...b.from] } }
    if (ts.isIdentifier(n)) {
      if (n.text === 'undefined') return null
      const d = declared(n), p = d && paramOf(d)
      if (p) return { shape: shapeOf(of.getTypeAtLocation(n), n), from: [p.id] }
      if (d && ts.isVariableDeclaration(d) && d.initializer && !d.type && ts.isIdentifier(d.name)) return bodyOf(d.initializer, deep + 1)
    }
    if (ts.isObjectLiteralExpression(n)) {
      // { ...body, more }: what the caller gives, and what stands here
      const from = n.properties.flatMap((q) => { const d = ts.isSpreadAssignment(q) && ts.isIdentifier(bare(q.expression)) ? declared(bare(q.expression)) : undefined, p = d && paramOf(d); return p ? [p.id] : [] })
      return { shape: shapeOf(of.getTypeAtLocation(n), n), from }
    }
    return { shape: shapeOf(of.getTypeAtLocation(n), n), from: [] }
  }
  /** The body of a function's own write, with what this caller gives in the place of its parameters. */
  function filled(b: Body, f: ts.FunctionLikeDeclaration, call: ts.CallExpression): Body {
    if (!b?.from.length) return b
    const parts = b.from.map((id): Body => {
      for (const [i, p] of f.parameters.entries()) {
        const a = call.arguments[i], lit = a && bare(a)
        if (idOf(p) === id) return a ? bodyOf(a) : null
        if (ts.isObjectBindingPattern(p.name)) for (const e of p.name.elements) if (idOf(e) === id) return !lit ? null : ts.isObjectLiteralExpression(lit) ? bodyOf(part(lit, (e.propertyName ?? e.name).getText())) : { shape: OPEN, from: [] }
      }
      return { shape: OPEN, from: [] }
    })
    const plain = (x: Shape): Shape => (x.t === 'any of' ? { ...x, of: x.of!.map(plain) } : { ...x, rest: undefined }), own = plain(b.shape), alone = b.from.length === 1 && own.t === 'object' && !Object.keys(own.k ?? {}).length || own.t === 'open' || own.t === 'string'
    if (alone) return parts[0]!
    return parts.reduce<{ shape: Shape; from: string[] }>((a, p) => (p ? { shape: joined(p.shape, a.shape), from: [...a.from, ...p.from] } : a), { shape: own, from: [] })
  }
  const joined = (a: Shape, b: Shape): Shape => (b.t === 'any of' ? { t: 'any of', of: b.of!.map((x) => joined(a, x)) } : a.t === 'any of' ? { t: 'any of', of: a.of!.map((x) => joined(x, b)) } : a.t === 'object' && b.t === 'object' ? { t: 'object', k: { ...b.k, ...a.k }, ...(a.rest ? { rest: a.rest } : {}) } : a.t === 'open' ? { ...b, rest: OPEN } : b)

  // ── the writes themselves ──
  const drafts = new Map<ts.FunctionLikeDeclaration, Draft[]>(), found = new Map<string, Write>(), unread = new Set<string>()
  const place = (n: ts.Node) => { const s = n.getSourceFile(); return `${relative(folder, s.fileName)}:${s.getLineAndCharacterOfPosition(n.getStart()).line + 1}` }
  const around = (n: ts.Node): ts.FunctionLikeDeclaration[] => { const out: ts.FunctionLikeDeclaration[] = []; for (let p = n.parent; p; p = p.parent) if (isFn(p)) out.push(p); return out }
  let news = false
  /** A write that is whole is kept; one that a caller completes waits at that function. */
  function add(n: ts.Node, d: Draft): void {
    for (const f of around(n)) {
      const mine = new Set(f.parameters.flatMap((p) => [idOf(p), ...(ts.isObjectBindingPattern(p.name) ? p.name.elements.map(idOf) : [])]))
      if (![...`${d.method} ${d.path}`.matchAll(HOLES)].some((m) => mine.has(m[1]!)) && !d.body?.from.some((x) => mine.has(x))) continue
      if (called.has(f)) { const list = drafts.get(f) ?? [], key = JSON.stringify(d); if (!list.some((x) => JSON.stringify(x) === key)) { drafts.set(f, [...list, d]); news = true } return }
      // A callback that nobody of ours calls by name: it gives what its type says, and the functions around it still count.
      const shut = (t: string) => t.replace(HOLES, (all, id: string) => (mine.has(id) ? ':x' : all))
      d = { ...d, method: shut(d.method), path: shut(d.path), body: d.body && { shape: d.body.shape, from: d.body.from.filter((x) => !mine.has(x)) } }
    }
    keep(place(n), d)
  }
  function keep(at: string, d: Draft): void {
    if (d.maybe && (!d.body || d.body.shape.t === 'open')) return
    const body = d.body?.shape.t === 'string' ? OPEN : d.body?.shape ?? null
    const verbs = d.method.split('‖'), paths = d.path.split('‖')
    for (const [i, p] of paths.entries()) for (const m of verbs.length === paths.length ? [verbs[i]!] : verbs) {
      const path = p.replace(HOLES, ':x').replace(/^.*?(?=\/api\/)/, '').replace(/\?.*$/, '').replace(/(:x)+/g, ':x')
      // A line of a look that sends nothing has a request without an address.
      if (!VERB.test(m) || !path) continue
      if (/^(\/api\/?((advertising|ebay-ads|agent)\/?)?)?:x$/.test(path)) { if (!d.maybe) unread.add(`${at} ${m} ${path}`) }
      else found.set(`${at} ${m} ${path}`, { at, method: m, path, body, ...(d.maybe ? { maybe: true } : {}) })
    }
  }
  const calls: Array<{ n: ts.CallExpression; f: ts.FunctionLikeDeclaration }> = []
  for (const s of sources) visit(s, (n) => { if (ts.isCallExpression(n)) { const f = functionOf(n); if (f) calls.push({ n, f }) } })
  const called = new Set(calls.map((c) => c.f)), first: Array<() => void> = []
  for (const s of sources) visit(s, (n) => {
    if (!ts.isObjectLiteralExpression(n)) return
    const how = part(n, 'method'), to = part(n, 'path') ?? part(n, 'url'), what = part(n, 'body')
    if (!how) { if (to && what && isText(to)) first.push(() => add(n, { method: 'POST', path: text(to), body: made(what), maybe: true })); return }
    const method = text(how)
    if (!method.split('‖').some((m) => VERB.test(m) || HOLE.test(m))) return
    const own = part(n, 'path') ?? part(n, 'url'), body = bodyOf(part(n, 'body') ?? n.properties.filter(ts.isSpreadAssignment).map((q) => bare(q.expression)).flatMap((e) => (ts.isConditionalExpression(e) ? [bare(e.whenTrue), bare(e.whenFalse)] : ts.isCallExpression(e) ? [resolved(e)] : [e])).flatMap((e) => (e && ts.isObjectLiteralExpression(e) ? [part(e, 'body')] : [])).find(Boolean))
    if (own) { first.push(() => add(n, { method, path: text(own), body })); return }
    for (const call of callsOf(n)) { const at = call.arguments.findIndex((a) => bare(a) === n || (ts.isIdentifier(bare(a)) && usesOf(bare(a), n))), url = call.arguments.slice(0, at < 0 ? undefined : at).reverse().find((a) => isText(a)); if (url) first.push(() => add(n, { method, path: inside(call, at) ?? text(url), body })) }
  })
  /** A body that is made when it is needed ("body: quickBody"): what that function answers. */
  function made(e: ts.Expression): Body { const g = of.getTypeAtLocation(e).getCallSignatures()[0]; return g ? { shape: shapeOf(of.getReturnTypeOfSignature(g), e), from: [] } : bodyOf(e) }
  /** Our own function gets the request and the end of its address (`call('/preview', { method, … })`): the whole address stands in there. */
  function inside(call: ts.CallExpression, at: number): string | null {
    const f = functionOf(call), p = f?.parameters[at]
    if (!f?.body || !p) return null
    let out: string | null = null
    visit(f.body, (c) => {
      if (out !== null || !ts.isCallExpression(c) || !c.arguments.some((a) => { const e = bare(a), is = (x: ts.Expression) => ts.isIdentifier(bare(x)) && declared(bare(x)) === p; return is(e) || (ts.isObjectLiteralExpression(e) && e.properties.some((q) => ts.isSpreadAssignment(q) && is(q.expression))) })) return
      const url = c.arguments.find((a) => isText(a))
      if (url) out = text(url, new Map(given2(f, call, new Map(), 0)))
    })
    return out
  }
  /** const write = (body) => ({ headers, body: JSON.stringify(body) }), spread into the request */
  function resolved(e: ts.CallExpression): ts.Expression | undefined { const f = functionOf(e); return f?.body && !ts.isBlock(f.body) ? bare(f.body) : undefined }
  /** The calls that get this request: as an argument itself, or by the name it was given. */
  function callsOf(n: ts.ObjectLiteralExpression): ts.CallExpression[] {
    let p: ts.Node = n.parent
    while (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isAsExpression(p)) p = p.parent
    if (ts.isCallExpression(p)) return [p]
    const list: ts.CallExpression[] = []
    if (ts.isVariableDeclaration(p)) { const f = around(n)[0]; if (f) visit(f, (c) => { if (ts.isCallExpression(c) && c.arguments.some((a) => ts.isIdentifier(bare(a)) && declared(bare(a)) === p)) list.push(c) }) }
    return list
  }
  function usesOf(a: ts.Node, n: ts.Node): boolean { const d = declared(a); return !!d && ts.isVariableDeclaration(d) && !!d.initializer && bare(d.initializer) === n }
  first.forEach((f) => f())

  // Each round completes what the last one found out about our own functions.
  for (let round = 0; round < 6 && (news || !round); round++) {
    news = false
    for (const { n, f } of calls) for (const d of drafts.get(f) ?? []) {
      if (around(n).includes(f)) continue
      const args = new Map(given2(f, n, new Map(), 0)), put = (t: string) => t.replace(HOLES, (all, id: string) => args.get(id) ?? all)
      const body = filled(d.body, f, n)
      // The function writes only when it is given a body; without one it reads.
      if (d.body?.from.length && !body && !HOLE.test(d.method)) continue
      add(n, { ...d, method: put(d.method), path: put(d.path), body })
    }
  }
  return { writes: [...found.values()].sort((a, b) => a.at.localeCompare(b.at)), unread: [...unread].sort() }
}
