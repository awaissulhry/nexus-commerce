import { join, relative, sep } from 'node:path'
import ts from 'typescript'

/**
 * What the web asks of the API, read from its source with TypeScript: for every call of the API's client (`api.get`, `.post`, `.request`, `.bytes`,
 * lib/api/client.ts) its method, its address, and the words of its query and of its body.
 *
 * The type checker lets an object with MORE fields pass wherever fewer are asked, and the API refuses a word it does not know. So a value that is
 * passed on whole is followed: into the constant it comes from, the function that made it, and every caller of the function it was given to. Where
 * nothing more can be followed, its type stands for it.
 */
export type Shape =
  | { readonly t: 'object'; readonly props: ReadonlyMap<string, Prop>; /** Where the object was written or named. */ readonly at: string }
  | { readonly t: 'list'; readonly of: Shape }
  | { readonly t: 'word'; readonly value: string | number | boolean | null }
  | { readonly t: 'string' | 'number' | 'boolean' | 'undefined' | 'any' }
  | { readonly t: 'either'; readonly of: readonly Shape[] }
export interface Prop {
  readonly shape: Shape
  /** It may be left out (or be `undefined`, which never travels). */
  readonly maybe: boolean
}
/**
 * One call, with one of the things it can send. `to`: every address it can go to (`*` for each part that is only known when it runs): which body goes
 * to which address is decided when it runs, so a body is right when ONE of them takes it.
 */
export interface WebAsk {
  readonly to: readonly { readonly method: string; readonly path: string }[]
  readonly query: Shape | null
  readonly body: Shape | null
  readonly at: string
}

const ANY: Shape = { t: 'any' }
const UNDEFINED: Shape = { t: 'undefined' }
const READY_WORDS: ReadonlySet<string> = new Set(['method', 'path', 'query', 'body', 'schema', 'idempotencyKey', 'signal', 'went'])
const CALLS_A_CHECKER = 700
const DEEP = 7
const STEPS = 14
const CLIENT_CALLS = new Set(['get', 'post', 'request', 'bytes'])

export const either = (shapes: readonly Shape[]): Shape => {
  const flat = shapes.flatMap((shape) => (shape.t === 'either' ? shape.of : [shape]))
  const kept: Shape[] = []
  const seen = new Set<string>()
  for (const shape of flat) {
    const key = shape.t === 'object' ? `o${shape.at}:${[...shape.props].map(([name, prop]) => `${name}${prop.maybe ? '?' : ''}`).join()}` : shape.t === 'word' ? `w${typeof shape.value}${shape.value}` : shape.t === 'list' ? `l${kept.length}` : shape.t
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(shape)
  }
  return kept.length === 1 ? kept[0]! : { t: 'either', of: kept }
}

/** Every call of the web. `web`: the folder of apps/factory-web. */
export function webAsks(web: string): WebAsk[] {
  const config = ts.readConfigFile(join(web, 'tsconfig.json'), ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, web)
  const roots = parsed.fileNames.filter((file) => !/\.test\.tsx?$|\/\.next|\/fixtures[^/]*\.tsx?$/.test(file))
  const options = { ...parsed.options, noEmit: true, incremental: false, skipLibCheck: true }
  const host = ts.createCompilerHost(options)
  // Comments are no part of what is asked, and half of the source is comments.
  host.jsDocParsingMode = ts.JSDocParsingMode.ParseNone
  const readSource = host.getSourceFile.bind(host)
  const read = new Map<string, ts.SourceFile | undefined>()
  host.getSourceFile = (file, ...rest) => {
    // The words of the pages are never sent: read as empty.
    if (!read.has(file)) read.set(file, /\/messages\/.*\.json$/.test(file) ? ts.createSourceFile(file, '{}', ts.ScriptTarget.JSON) : readSource(file, ...rest))
    return read.get(file)
  }
  let program = ts.createProgram(roots, options, host)
  let checker = program.getTypeChecker()
  const src = join(web, 'src')
  const files = program.getSourceFiles().filter((file) => file.fileName.startsWith(src))
  const place = (node: ts.Node): string => {
    const file = node.getSourceFile()
    return `${relative(src, file.fileName).split(sep).join('/')}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  }

  const target = (symbol: ts.Symbol | undefined): ts.Symbol | undefined => (symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol)
  type Fn = ts.FunctionLikeDeclaration
  const functionOf = (declaration: ts.Declaration | undefined): Fn | null => {
    if (!declaration) return null
    if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration) || ts.isFunctionExpression(declaration) || ts.isArrowFunction(declaration)) return declaration
    if ((ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)) && declaration.initializer) {
      let value: ts.Expression = plain(declaration.initializer)
      // useCallback(fn, deps), memo-like wrappers: the function inside.
      if (ts.isCallExpression(value) && value.arguments[0] && /^(?:React\.)?use(?:Callback|Event|EffectEvent|Stable\w*)$/.test(value.expression.getText())) value = plain(value.arguments[0])
      if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value
    }
    return null
  }
  const plain = (node: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node) ? plain(node.expression) : ts.isAwaitExpression(node) ? plain(node.expression) : node
  const calledFn = (call: ts.CallExpression): Fn | null => functionOf(target(checker.getSymbolAtLocation(ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression))?.declarations?.find((entry) => functionOf(entry) !== null && (functionOf(entry) as Fn).body))

  const enclosing = (node: ts.Node): Fn | null => {
    for (let up = node.parent; up; up = up.parent) if (ts.isFunctionLike(up) && 'body' in up) return up as Fn
    return null
  }
  // Calls by the name they are written with; whom a call really reaches is asked only for the names that matter (the whole web has too many).
  const calledAs = new Map<string, ts.CallExpression[]>()
  const clientCalls: ts.CallExpression[] = []
  const ready: ts.ObjectLiteralExpression[] = []
  const links: ts.Expression[] = []
  const isClient = (call: ts.CallExpression): boolean => {
    if (!ts.isPropertyAccessExpression(call.expression) || !CLIENT_CALLS.has(call.expression.name.text) || call.arguments.length === 0) return false
    const first = call.arguments[0]!
    if (ts.isStringLiteralLike(first) && !/^(?:\/|[A-Z]+$)/.test(first.text)) return false
    if (ts.isIdentifier(call.expression.expression) && /^(?:map|params|search|url|headers|searchParams|cache|store|storage|now|current|new|formatters|held|byId|known|seen)$/i.test(call.expression.expression.text)) return false
    const declaration = checker.getSymbolAtLocation(call.expression.name)?.declarations?.[0]
    return !!declaration && /\/lib\/api\/client\.ts$/.test(declaration.getSourceFile().fileName)
  }
  for (const file of files) {
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        if (isClient(node)) clientCalls.push(node)
        else {
          const name = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : null
          if (name) {
            const list = calledAs.get(name)
            if (list) list.push(node)
            else calledAs.set(name, [node])
          }
        }
      }
      if ((ts.isStringLiteralLike(node) && node.text.startsWith('/api/')) || (ts.isTemplateExpression(node) && node.head.text.startsWith('/api/'))) links.push(node)
      // A request put together first and sent later: only a request's own words. A page that keeps what somebody typed has a `path` too, its own address.
      if (ts.isObjectLiteralExpression(node) && ['path', 'body'].every((name) => node.properties.some((entry) => entry.name?.getText() === name)) && node.properties.every((entry) => READY_WORDS.has(entry.name?.getText() ?? '')) && node.properties.some((entry) => ts.isPropertyAssignment(entry) && entry.name.getText() === 'path')) ready.push(node)
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  const knownCallers = new Map<Fn, readonly ts.CallExpression[]>()
  const nameOf = (fn: Fn): string | null => {
    if (fn.name && (ts.isIdentifier(fn.name) || ts.isStringLiteral(fn.name))) return fn.name.text
    let up: ts.Node = fn.parent
    while (ts.isParenthesizedExpression(up) || ts.isAsExpression(up) || ts.isSatisfiesExpression(up) || ts.isCallExpression(up)) up = up.parent
    return (ts.isVariableDeclaration(up) || ts.isPropertyAssignment(up)) && ts.isIdentifier(up.name) ? up.name.text : null
  }
  const isShared = (fn: Fn): boolean => {
    let up: ts.Node = fn
    while (up.parent && !ts.isSourceFile(up.parent)) up = up.parent
    return ts.canHaveModifiers(up) && (ts.getModifiers(up) ?? []).some((entry) => entry.kind === ts.SyntaxKind.ExportKeyword)
  }
  const callersOf = (fn: Fn): readonly ts.CallExpression[] => {
    const known = knownCallers.get(fn)
    if (known) return known
    const name = nameOf(fn)
    const all = name ? (calledAs.get(name) ?? []) : []
    // What a file keeps for itself is called in that file only.
    const near = isShared(fn) ? all : all.filter((call) => call.getSourceFile() === fn.getSourceFile())
    const list = near.length > 400 ? [] : near.filter((call) => calledFn(call) === fn)
    knownCallers.set(fn, list)
    return list
  }

  /** What a function was given, when it is looked at for ONE of its callers. */
  type Env = ReadonlyMap<ts.ParameterDeclaration, { readonly node: ts.Expression | null; readonly env: Env }>
  const NONE: Env = new Map()
  const bind = (fn: Fn, call: ts.CallExpression, env: Env): Env => new Map(fn.parameters.map((parameter, index) => [parameter, { node: call.arguments[index] ?? parameter.initializer ?? null, env }]))

  const typeMemo = new Map<ts.Type, Shape>()
  function typeShape(type: ts.Type, at: ts.Node, deep = 0): Shape {
    if (deep > DEEP) return ANY
    const flags = type.flags
    if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return ANY
    if (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) return UNDEFINED
    if (flags & ts.TypeFlags.Null) return { t: 'word', value: null }
    if (type.isStringLiteral() || type.isNumberLiteral()) return { t: 'word', value: type.value }
    if (flags & ts.TypeFlags.BooleanLiteral) return { t: 'word', value: checker.typeToString(type) === 'true' }
    if (flags & ts.TypeFlags.Boolean) return { t: 'boolean' }
    if (flags & (ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping)) return { t: 'string' }
    if (flags & (ts.TypeFlags.Number | ts.TypeFlags.Enum | ts.TypeFlags.NumberLiteral)) return { t: 'number' }
    const known = typeMemo.get(type)
    if (known) return known.t === 'object' && deep === 0 ? { ...known, at: `${known.at.split(',')[0]}, ${place(at)}` } : known
    if (type.isUnion()) return either(type.types.map((entry) => typeShape(entry, at, deep)))
    if (flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess | ts.TypeFlags.Conditional | ts.TypeFlags.Index | ts.TypeFlags.Substitution)) {
      const base = checker.getBaseConstraintOfType(type)
      return base && base !== type ? typeShape(base, at, deep + 1) : ANY
    }
    if (type.getCallSignatures().length > 0) return ANY
    if (checker.isArrayType(type) || checker.isTupleType(type)) return { t: 'list', of: either(checker.getTypeArguments(type as ts.TypeReference).map((entry) => typeShape(entry, at, deep + 1))) }
    if (type.getStringIndexType()) return ANY
    const name = (type.aliasSymbol ?? type.symbol)?.name ?? ''
    if (/^(?:Date|File|Blob|Map|Set|FormData|Uint8Array|ArrayBuffer|Promise|ReadonlyMap|ReadonlySet)$/.test(name)) return ANY
    const props = new Map<string, Prop>()
    const shape: Shape = { t: 'object', props, at: `${name && !name.startsWith('__') ? name : 'a value'}, ${place(at)}` }
    typeMemo.set(type, shape)
    for (const property of checker.getPropertiesOfType(type)) {
      const own = checker.getTypeOfSymbolAtLocation(property, at)
      const said = typeShape(own, at, deep + 1)
      props.set(property.name, propOf(said, (property.flags & ts.SymbolFlags.Optional) !== 0))
    }
    return shape
  }
  const propOf = (shape: Shape, optional: boolean): Prop => {
    if (shape.t === 'undefined') return { shape, maybe: true }
    if (shape.t !== 'either') return { shape, maybe: optional }
    const rest = shape.of.filter((entry) => entry.t !== 'undefined')
    return { shape: either(rest), maybe: optional || rest.length < shape.of.length }
  }

  const busy = new Set<ts.Node>()
  const followedBefore = new Map<ts.Node, Shape>()
  function shapeOf(given: ts.Expression, env: Env, steps = 0): Shape {
    const node = plain(given)
    const byType = (): Shape => typeShape(checker.getTypeAtLocation(node), node)
    if (steps > STEPS || busy.has(node)) return byType()
    const known = env.size === 0 ? followedBefore.get(node) : undefined
    if (known) return known
    busy.add(node)
    try {
      const shape = agreed(followed(node, env, steps, byType), byType())
      if (env.size === 0) followedBefore.set(node, shape)
      return shape
    } finally {
      busy.delete(node)
    }
  }
  /** What was followed, without the nothing (`null`, `undefined`) that TypeScript knows is not there at this place: a check before the call took it out. */
  function agreed(shape: Shape, said: Shape, deep = 0): Shape {
    if (deep > 4 || said.t === 'any') return shape
    if (shape.t === 'any') return said
    const saids = said.t === 'either' ? said.of : [said]
    if (saids.some((entry) => entry.t === 'any')) return shape
    const mayBe = (entry: Shape): boolean => (entry.t === 'undefined' ? saids.some((one) => one.t === 'undefined') : !(entry.t === 'word' && entry.value === null) || saids.some((one) => one.t === 'word' && one.value === null))
    if (shape.t === 'either') {
      const kept = shape.of.filter(mayBe)
      return kept.length === 0 ? said : either(kept.map((entry) => agreed(entry, said, deep + 1)))
    }
    if (!mayBe(shape)) return said
    if (shape.t === 'list') {
      const lists = saids.filter((entry) => entry.t === 'list')
      return lists.length > 0 ? { t: 'list', of: agreed(shape.of, either(lists.map((entry) => entry.of)), deep + 1) } : shape
    }
    if (shape.t !== 'object') return shape
    const objects = saids.filter((entry) => entry.t === 'object')
    if (objects.length === 0) return shape
    return {
      ...shape,
      props: new Map(
        [...shape.props].map(([name, prop]) => {
          const own = objects.map((entry) => entry.props.get(name))
          if (own.some((entry) => entry === undefined)) return [name, prop]
          const known = own as Prop[]
          return [name, { shape: agreed(prop.shape, either(known.map((entry) => entry.shape)), deep + 1), maybe: prop.maybe && known.some((entry) => entry.maybe) }]
        }),
      ),
    }
  }
  /** Only an object, or a list of them, can hold a word its type does not say. */
  const holdsObject = (shape: Shape): boolean => shape.t === 'object' || shape.t === 'any' || (shape.t === 'list' && holdsObject(shape.of)) || (shape.t === 'either' && shape.of.some(holdsObject))

  function followed(node: ts.Expression, env: Env, steps: number, byType: () => Shape): Shape {
    if (ts.isObjectLiteralExpression(node)) return literal(node, env, steps)
    const chosen = ts.isConditionalExpression(node) ? chosenOf(node, env) : null
    if (chosen) return shapeOf(chosen, env, steps + 1)
    if (ts.isConditionalExpression(node)) return either([shapeOf(node.whenTrue, env, steps + 1), shapeOf(node.whenFalse, env, steps + 1)])
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return holdsObject(byType()) ? either([shapeOf(node.right, env, steps + 1), UNDEFINED]) : byType()
      if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) {
        if (!holdsObject(byType())) return byType()
        const left = shapeOf(node.left, env, steps + 1)
        const sure = left.t !== 'any' && !(left.t === 'either' ? left.of : [left]).some((entry) => entry.t === 'undefined' || (entry.t === 'word' && entry.value === null))
        return sure ? left : either([notNothing(left), shapeOf(node.right, env, steps + 1)])
      }
      return byType()
    }
    const said = byType()
    if (!holdsObject(said)) {
      // A plain value: what one caller gives says more than the parameter's type ("RECEIVED" of all the words).
      if (ts.isIdentifier(node)) {
        const bound = boundOf(node, env)
        if (bound?.node) return shapeOf(bound.node, bound.env, steps + 1)
      }
      return said
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.length === 0 ? { t: 'list', of: ANY } : { t: 'list', of: thing(node.elements.map((entry) => (ts.isSpreadElement(entry) ? itemOf(shapeOf(entry.expression, env, steps + 1)) : shapeOf(entry, env, steps + 1)))) }
    if (ts.isIdentifier(node)) return ofName(node, env, steps, said)
    if (ts.isPropertyAccessExpression(node)) {
      const holder = shapeOf(node.expression, env, steps + 1)
      return partOf(holder, node.name.text) ?? said
    }
    if (ts.isCallExpression(node)) return ofCall(node, env, steps, said)
    return said
  }
  /** Which side of `a ? b : c` it is where what the caller gave decides it; null: only the running app knows. */
  function chosenOf(node: ts.ConditionalExpression, env: Env): ts.Expression | null {
    const is = holds(node.condition, env)
    return is === null ? null : is ? node.whenTrue : node.whenFalse
  }
  function holds(given: ts.Expression, env: Env): boolean | null {
    const node = plain(given)
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const inside = holds(node.operand, env)
      return inside === null ? null : !inside
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
      const [left, right] = [valueOf(node.left, env), valueOf(node.right, env)]
      return left === null || right === null ? null : (left.value === right.value) === (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken)
    }
    const value = valueOf(node, env)
    return value === null ? null : Boolean(value.value)
  }
  function valueOf(given: ts.Expression, env: Env, deep = 0): { readonly value: unknown } | null {
    const node = plain(given)
    if (deep > 6) return null
    if (ts.isStringLiteralLike(node)) return { value: node.text }
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) return { value: node }
    if (node.kind === ts.SyntaxKind.NullKeyword) return { value: null }
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) return { value: node.kind === ts.SyntaxKind.TrueKeyword }
    if (ts.isIdentifier(node)) {
      if (node.text === 'undefined') return { value: undefined }
      const bound = boundOf(node, env)
      if (bound) return bound.node ? valueOf(bound.node, bound.env, deep + 1) : { value: undefined }
    }
    return null
  }
  /** What a list holds: a place with nothing in it is no thing of the list. */
  const thing = (shapes: readonly Shape[]): Shape => {
    const all = shapes.flatMap((entry) => (entry.t === 'either' ? entry.of : [entry])).filter((entry) => entry.t !== 'undefined')
    return all.length === 0 ? ANY : either(all)
  }
  const notNothing = (shape: Shape): Shape => (shape.t === 'either' ? either(shape.of.filter((entry) => entry.t !== 'undefined' && !(entry.t === 'word' && entry.value === null))) : shape)
  const itemOf = (shape: Shape): Shape => (shape.t === 'list' ? shape.of : shape.t === 'either' ? thing(shape.of.filter((entry) => entry.t === 'list').map(itemOf)) : ANY)
  function partOf(holder: Shape, name: string): Shape | null {
    if (holder.t === 'object') {
      const prop = holder.props.get(name)
      return prop ? (prop.maybe ? either([prop.shape, UNDEFINED]) : prop.shape) : null
    }
    if (holder.t === 'either') {
      const parts = holder.of.filter((entry) => entry.t === 'object').map((entry) => partOf(entry, name))
      return parts.length > 0 && parts.every((entry) => entry !== null) ? either(parts as Shape[]) : null
    }
    return null
  }
  function literal(node: ts.ObjectLiteralExpression, env: Env, steps: number): Shape {
    // A spread of one of several objects makes one of several objects.
    let made: Map<string, Prop>[] = [new Map()]
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = shapeOf(property.expression, env, steps + 1)
        const options = spread.t === 'either' ? spread.of : [spread]
        if (options.some((entry) => entry.t === 'any')) return ANY
        const objects = options.filter((entry) => entry.t === 'object')
        const none = objects.length < options.length
        if (objects.length === 0) continue
        if (made.length * (objects.length + (none ? 1 : 0)) > 24) {
          // Too many mixes: each word that may come is there, and may be left out.
          for (const one of made) for (const object of objects) for (const [name, prop] of object.props) one.set(name, { shape: one.has(name) ? either([one.get(name)!.shape, prop.shape]) : prop.shape, maybe: one.has(name) ? one.get(name)!.maybe && prop.maybe : true })
          continue
        }
        made = made.flatMap((one) => [
          ...objects.map((object) => {
            const next = new Map(one)
            for (const [name, prop] of object.props) next.set(name, prop.maybe && one.has(name) ? { shape: either([one.get(name)!.shape, prop.shape]), maybe: one.get(name)!.maybe } : prop)
            return next
          }),
          ...(none ? [one] : []),
        ])
        continue
      }
      const name = property.name && (ts.isComputedPropertyName(property.name) ? computed(property.name.expression) : property.name.getText().replace(/^['"]|['"]$/g, ''))
      if (!name) return ANY
      const value = ts.isPropertyAssignment(property) ? shapeOf(property.initializer, env, steps + 1) : ts.isShorthandPropertyAssignment(property) ? ofShorthand(property, env, steps) : ANY
      for (const one of made) one.set(name, propOf(value, false))
    }
    return either(made.map((props, index) => ({ t: 'object' as const, props, at: `${place(node)}${index > 0 ? ` (${index + 1})` : ''}` })))
  }
  const computed = (node: ts.Expression): string | null => {
    const type = checker.getTypeAtLocation(node)
    return type.isStringLiteral() ? type.value : null
  }
  function ofShorthand(property: ts.ShorthandPropertyAssignment, env: Env, steps: number): Shape {
    const said = typeShape(checker.getTypeAtLocation(property.name), property.name)
    const symbol = checker.getShorthandAssignmentValueSymbol(property)
    return ofSymbol(symbol, env, steps, said, holdsObject(said) || said.t === 'any')
  }
  const boundOf = (node: ts.Identifier, env: Env) => {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration
    return declaration && ts.isParameter(declaration) ? env.get(declaration) : undefined
  }
  const ofName = (node: ts.Identifier, env: Env, steps: number, said: Shape): Shape => ofSymbol(checker.getSymbolAtLocation(node), env, steps, said, true)

  /** `const body = {}` and then `body.size = …`: what is put in after it was made may come too. */
  function withLater(declaration: ts.VariableDeclaration, made: Shape, env: Env, steps: number): Shape {
    const scope = enclosing(declaration)
    if (!ts.isIdentifier(declaration.name) || !scope?.body || made.t === 'any') return made
    const name = declaration.name.text
    const added = new Map<string, Prop>()
    let open = false
    const visit = (node: ts.Node): void => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = plain(node.left)
        if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(plain(left.expression)) && (plain(left.expression) as ts.Identifier).text === name) added.set(left.name.text, { shape: propOf(either([...(added.has(left.name.text) ? [added.get(left.name.text)!.shape] : []), shapeOf(node.right, env, steps + 1)]), true).shape, maybe: true })
        if (ts.isElementAccessExpression(left) && ts.isIdentifier(plain(left.expression)) && (plain(left.expression) as ts.Identifier).text === name) {
          const key = checker.getTypeAtLocation(left.argumentExpression)
          const keys = (key.isUnion() ? key.types : [key]).map((entry) => (entry.isStringLiteral() ? entry.value : null))
          if (keys.includes(null)) open = true
          else for (const one of keys as string[]) added.set(one, { shape: ANY, maybe: true })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(scope.body)
    if (open) return ANY
    if (added.size === 0) return made
    const add = (shape: Shape): Shape =>
      shape.t === 'object' ? { ...shape, props: new Map([...shape.props, ...[...added].map(([key, prop]): [string, Prop] => [key, shape.props.has(key) ? { shape: either([shape.props.get(key)!.shape, prop.shape]), maybe: shape.props.get(key)!.maybe } : prop])]) } : shape.t === 'either' ? either(shape.of.map(add)) : shape
    return add(made)
  }
  function ofSymbol(found: ts.Symbol | undefined, env: Env, steps: number, said: Shape, object: boolean): Shape {
    const declaration = target(found)?.valueDeclaration
    if (!declaration) return said
    if (ts.isVariableDeclaration(declaration)) {
      const constant = (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0
      return constant && declaration.initializer && object ? withLater(declaration, shapeOf(declaration.initializer, env, steps + 1), env, steps) : said
    }
    if (ts.isParameter(declaration)) return ofParameter(declaration, env, steps, said, object)
    if (ts.isBindingElement(declaration) && object) {
      const pattern = declaration.parent
      const owner = pattern.parent
      if (!ts.isObjectBindingPattern(pattern) || declaration.dotDotDotToken) {
        if (!declaration.dotDotDotToken || !ts.isObjectBindingPattern(pattern) || !(ts.isParameter(owner) || ts.isVariableDeclaration(owner))) return said
        // `{ a, ...rest }`: what is left of the whole.
        const whole = ts.isParameter(owner) ? ofParameter(owner, env, steps, typeShape(checker.getTypeAtLocation(owner), owner), true) : owner.initializer ? shapeOf(owner.initializer, env, steps + 1) : said
        const taken = new Set(pattern.elements.filter((entry) => entry !== declaration).map((entry) => (entry.propertyName ?? entry.name).getText()))
        const without = (shape: Shape): Shape => (shape.t === 'object' ? { ...shape, props: new Map([...shape.props].filter(([name]) => !taken.has(name))) } : shape.t === 'either' ? either(shape.of.map(without)) : shape)
        return without(whole)
      }
      const name = (declaration.propertyName ?? declaration.name).getText()
      const holder = ts.isParameter(owner) ? ofParameter(owner, env, steps, typeShape(checker.getTypeAtLocation(owner), owner), true) : ts.isVariableDeclaration(owner) && owner.initializer ? shapeOf(owner.initializer, env, steps + 1) : null
      return (holder && partOf(holder, name)) ?? said
    }
    return said
  }
  function ofParameter(parameter: ts.ParameterDeclaration, env: Env, steps: number, said: Shape, object: boolean): Shape {
    const bound = env.get(parameter)
    if (bound) return bound.node ? shapeOf(bound.node, bound.env, steps + 1) : said
    if (!object || steps > STEPS) return said
    const fn = parameter.parent as Fn
    // The row of `rows.map((row) => …)`: one of the list.
    const up = fn.parent
    if (ts.isCallExpression(up) && ts.isPropertyAccessExpression(up.expression) && /^(?:map|flatMap|filter|forEach|find)$/.test(up.expression.name.text) && up.arguments[0] === fn && fn.parameters[0] === parameter) {
      const item = itemOf(shapeOf(up.expression.expression, env, steps + 1))
      return item.t === 'any' ? said : item
    }
    const list = callersOf(fn)
    if (list.length === 0 || list.length > 60) return said
    const index = fn.parameters.indexOf(parameter)
    return either([said, ...list.flatMap((call) => (call.arguments[index] && !call.arguments.slice(0, index + 1).some(ts.isSpreadElement) ? [shapeOf(call.arguments[index]!, NONE, steps + 1)] : []))].filter((_, at, all) => at > 0 || all.length === 1))
  }
  function returned(fn: Fn): ts.Expression[] {
    if (!fn.body) return []
    if (!ts.isBlock(fn.body)) return [fn.body]
    const out: ts.Expression[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionLike(node)) return
      if (ts.isReturnStatement(node)) {
        if (node.expression) out.push(node.expression)
        return
      }
      ts.forEachChild(node, visit)
    }
    visit(fn.body)
    return out
  }
  /** `Object.fromEntries(Object.entries(X).filter(…))`: X without what is empty. */
  const nothingLeftOut = (node: ts.CallExpression): ts.Expression | null => {
    if (node.expression.getText() !== 'Object.fromEntries' || !node.arguments[0]) return null
    let inner = plain(node.arguments[0])
    while (ts.isCallExpression(inner) && ts.isPropertyAccessExpression(inner.expression) && inner.expression.name.text === 'filter') inner = plain(inner.expression.expression)
    return ts.isCallExpression(inner) && inner.expression.getText() === 'Object.entries' && inner.arguments[0] ? inner.arguments[0] : null
  }
  const isMaybeNothing = (shape: Shape): boolean => (shape.t === 'either' ? shape.of.some(isMaybeNothing) : shape.t === 'undefined' || (shape.t === 'word' && (shape.value === null || shape.value === '')))
  const mayAllBeLeftOut = (shape: Shape): Shape =>
    shape.t === 'either' ? either(shape.of.map(mayAllBeLeftOut)) : shape.t === 'object' ? { ...shape, props: new Map([...shape.props].map(([name, prop]) => [name, { shape: notNothing(prop.shape), maybe: prop.maybe || isMaybeNothing(prop.shape) }])) } : shape
  function ofCall(node: ts.CallExpression, env: Env, steps: number, said: Shape): Shape {
    const filtered = nothingLeftOut(node)
    if (filtered) return mayAllBeLeftOut(shapeOf(filtered, env, steps + 1))
    if (ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text
      const first = node.arguments[0] && plain(node.arguments[0])
      if ((name === 'map' || name === 'flatMap') && first) {
        const fn = ts.isArrowFunction(first) || ts.isFunctionExpression(first) ? first : functionOf(target(checker.getSymbolAtLocation(first))?.declarations?.[0])
        if (fn) {
          const shapes = returned(fn).map((entry) => shapeOf(entry, env, steps + 1))
          return shapes.length === 0 ? said : name === 'map' ? { t: 'list', of: thing(shapes) } : { t: 'list', of: thing(shapes.map((shape) => (shape.t === 'list' || shape.t === 'either' ? itemOf(shape) : shape))) }
        }
        return said
      }
      if (/^(?:filter|slice|sort|toSorted|reverse|toReversed|concat)$/.test(name)) return shapeOf(node.expression.expression, env, steps + 1)
    }
    if (/^(?:React\.)?useMemo$/.test(node.expression.getText()) && node.arguments[0]) {
      const inner = plain(node.arguments[0])
      if (ts.isArrowFunction(inner)) return either(returned(inner).map((entry) => shapeOf(entry, env, steps + 1)))
    }
    const fn = calledFn(node)
    if (!fn || fn.asteriskToken || steps > STEPS - 3) return said
    const back = returned(fn)
    if (back.length === 0 || back.length > 12) return said
    return either(back.map((entry) => shapeOf(entry, bind(fn, node, env), steps + 1)))
  }

  /** The objects written in the source that a name can stand for here. */
  function writtenOf(given: ts.Expression, env: Env, steps = 0): { readonly node: ts.ObjectLiteralExpression; readonly env: Env }[] {
    const node = plain(given)
    if (steps > 8) return []
    if (ts.isObjectLiteralExpression(node)) return [{ node, env }]
    if (ts.isConditionalExpression(node)) return [...writtenOf(node.whenTrue, env, steps + 1), ...writtenOf(node.whenFalse, env, steps + 1)]
    if (ts.isIdentifier(node)) {
      const bound = boundOf(node, env)
      if (bound) return bound.node ? writtenOf(bound.node, bound.env, steps + 1) : []
      const declaration = target(checker.getSymbolAtLocation(node))?.valueDeclaration
      return declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const ? writtenOf(declaration.initializer, env, steps + 1) : []
    }
    if (ts.isCallExpression(node)) {
      const fn = calledFn(node)
      return fn ? returned(fn).flatMap((entry) => writtenOf(entry, bind(fn, node, env), steps + 1)) : []
    }
    return []
  }

  /** `new URLSearchParams({ format, language }).toString()`: `format=*&language=*`. */
  function searchWordsOf(given: ts.Expression): string | null {
    const node = ts.isCallExpression(given) && ts.isPropertyAccessExpression(given.expression) && given.expression.name.text === 'toString' ? plain(given.expression.expression) : given
    if (!ts.isNewExpression(node) || node.expression.getText() !== 'URLSearchParams' || !node.arguments?.[0]) return null
    const first = plain(node.arguments[0])
    return ts.isObjectLiteralExpression(first) ? first.properties.flatMap((property) => (property.name ? [`${property.name.getText().replace(/['"]/g, '')}=*`] : [])).join('&') : null
  }

  // The address: every way it can read, `*` where only the running app knows.
  function pathsOf(given: ts.Expression, env: Env, steps = 0): string[] {
    const node = plain(given)
    if (ts.isStringLiteralLike(node)) return [node.text]
    if (steps > STEPS) return ['*']
    const search = searchWordsOf(node)
    if (search) return [search]
    if (ts.isTemplateExpression(node)) {
      let all = [node.head.text]
      for (const span of node.templateSpans) {
        const parts = pathsOf(span.expression, env, steps + 1)
        all = all.flatMap((start) => (parts.length > 12 ? ['*'] : parts).map((part) => `${start}${part}${span.literal.text}`))
      }
      return [...new Set(all)].slice(0, 200)
    }
    const chosen = ts.isConditionalExpression(node) ? chosenOf(node, env) : null
    if (chosen) return pathsOf(chosen, env, steps + 1)
    if (ts.isConditionalExpression(node)) return [...pathsOf(node.whenTrue, env, steps + 1), ...pathsOf(node.whenFalse, env, steps + 1)]
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return pathsOf(node.left, env, steps + 1).flatMap((left) => pathsOf(node.right, env, steps + 1).map((right) => `${left}${right}`))
    if (ts.isIdentifier(node)) {
      const bound = boundOf(node, env)
      if (bound?.node) return pathsOf(bound.node, bound.env, steps + 1)
      const declaration = target(checker.getSymbolAtLocation(node))?.valueDeclaration
      if (declaration && ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent) && ts.isParameter(declaration.parent.parent)) {
        const whole = env.get(declaration.parent.parent)
        const name = (declaration.propertyName ?? declaration.name).getText()
        const found = whole?.node ? writtenOf(whole.node, whole.env).flatMap((entry) => entry.node.properties.flatMap((property) => (ts.isPropertyAssignment(property) && property.name.getText() === name ? pathsOf(property.initializer, entry.env, steps + 1) : []))) : []
        if (found.length > 0) return [...new Set(found)]
      }
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) return pathsOf(declaration.initializer, env, steps + 1)
    }
    if (ts.isPropertyAccessExpression(node)) {
      const found = writtenOf(node.expression, env).flatMap((entry) => entry.node.properties.filter(ts.isPropertyAssignment).filter((property) => property.name.getText() === node.name.text).flatMap((property) => pathsOf(property.initializer, entry.env, steps + 1)))
      if (found.length > 0) return [...new Set(found)]
    }
    const type = checker.getTypeAtLocation(node)
    const words = (type.isUnion() ? type.types : [type]).filter((entry) => !(entry.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)))
    if (words.length > 0 && words.every((entry) => entry.isStringLiteral())) return words.map((entry) => (entry as ts.StringLiteralType).value)
    if (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) {
      const table = ts.isIdentifier(node.expression) ? target(checker.getSymbolAtLocation(node.expression))?.valueDeclaration : undefined
      const object = table && ts.isVariableDeclaration(table) && table.initializer ? plain(table.initializer) : undefined
      const inside = object && ts.isCallExpression(object) && object.arguments[0] ? plain(object.arguments[0]) : object
      if (inside && ts.isObjectLiteralExpression(inside)) {
        const wanted = ts.isPropertyAccessExpression(node) ? node.name.text : null
        const index = ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : null
        const values = inside.properties.filter(ts.isPropertyAssignment).filter((entry) => index === null || entry.name.getText().replace(/['"]/g, '') === index).filter((entry) => wanted === null || entry.name.getText().replace(/['"]/g, '') === wanted)
        if (values.length > 0) return values.flatMap((entry) => pathsOf(entry.initializer, env, steps + 1))
      }
    }
    if (ts.isCallExpression(node)) {
      const fn = calledFn(node)
      const back = fn ? returned(fn) : []
      if (fn && back.length > 0 && back.length < 8) {
        const made = back.flatMap((entry) => pathsOf(entry, bind(fn, node, env), steps + 1))
        if (made.some((entry) => entry !== '*')) return [...new Set(made)]
      }
    }
    return ['*']
  }

  /** What the checker learned stays in memory: a new one, over the same files, every so many calls. */
  const renew = (): void => {
    typeMemo.clear()
    followedBefore.clear()
    program = ts.createProgram(roots, options, host, program)
    checker = program.getTypeChecker()
  }
  const asks: WebAsk[] = []
  /** Whether the call's address or its whole second part is what the function was given: then each caller asks something else. */
  const isGiven = (node: ts.Expression | undefined, env: Env): boolean => {
    if (!node) return false
    const inner = plain(node)
    if (ts.isIdentifier(inner)) {
      const declaration = checker.getSymbolAtLocation(inner)?.valueDeclaration
      if (declaration && ts.isParameter(declaration)) return !env.has(declaration)
      if (declaration && ts.isBindingElement(declaration) && ts.isParameter(declaration.parent.parent)) return !env.has(declaration.parent.parent)
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) return isGiven(declaration.initializer, env)
      return false
    }
    if (ts.isPropertyAccessExpression(inner) && ts.isIdentifier(inner.expression)) return isGiven(inner.expression, env)
    if (ts.isObjectLiteralExpression(inner)) return inner.properties.some((property) => ts.isSpreadAssignment(property) && isGiven(property.expression, env))
    if (ts.isTemplateExpression(inner)) return inner.head.text === '' && isGiven(inner.templateSpans[0]?.expression, env)
    return false
  }
  function record(call: ts.CallExpression, fn: Fn | null, env: Env, at: string, depth: number): void {
    const name = (call.expression as ts.PropertyAccessExpression).name.text
    // `queue.enqueue(kind, payload)`: kept on the floor's device and sent later; its kind stands for the address.
    const later = name === 'enqueue'
    const [methodNode, pathNode, optionsNode] = name === 'request' ? call.arguments : [undefined, call.arguments[0], call.arguments[1]]
    if (!pathNode) return
    // Inner functions of the same function are looked through: the one that was given something is the one with callers.
    if (depth < 5) {
      for (let holder = fn; holder; holder = enclosing(holder)) {
        const own = holder
        const wanted = [methodNode, pathNode, optionsNode].some((entry) => entry && isGiven(entry, env) && givenBy(entry, env, own))
        const list = wanted ? callersOf(own) : []
        if (list.length > 0) {
          for (const caller of list) record(call, enclosing(caller), new Map([...env, ...bind(own, caller, NONE)]), `${place(caller)} (by ${at})`, depth + 1)
          return
        }
      }
    }
    const paths = pathsOf(pathNode, env)
    if (later) return void asks.push({ to: paths.map((path) => ({ method: 'LATER', path })), query: null, body: optionsNode ? shapeOf(optionsNode, env) : null, at })
    const methods = methodNode ? pathsOf(methodNode, env) : [name === 'post' ? 'POST' : 'GET']
    const options = optionsNode ? shapeOf(optionsNode, env) : null
    const objects = options === null ? [null] : options.t === 'either' ? options.of : [options]
    for (const option of objects) {
      if (option?.t === 'undefined') continue
      const part = (key: string): Shape | null => (option?.t === 'object' ? (partOf(option, key) ?? null) : option?.t === 'any' ? ANY : null)
      const own = option?.t === 'object' ? option.props.get('method')?.shape : undefined
      const said = name === 'bytes' && own ? (own.t === 'either' ? own.of : [own]).flatMap((entry) => (entry.t === 'word' ? [String(entry.value)] : [])) : methods
      const to = (said.length > 0 ? said : ['GET']).flatMap((method) => paths.map((path) => ({ method, path })))
      const sends = part('body') ?? (name === 'bytes' ? ({ t: 'object', props: new Map(), at } as Shape) : null)
      asks.push({ to, query: part('query'), body: to.every((one) => one.method === 'GET') ? null : sends, at })
    }
  }
  function givenBy(node: ts.Expression, env: Env, fn: Fn): boolean {
    const inner = plain(node)
    if (ts.isIdentifier(inner)) {
      const declaration = checker.getSymbolAtLocation(inner)?.valueDeclaration
      if (declaration && ts.isParameter(declaration)) return declaration.parent === fn && !env.has(declaration)
      if (declaration && ts.isBindingElement(declaration) && ts.isParameter(declaration.parent.parent)) return declaration.parent.parent.parent === fn && !env.has(declaration.parent.parent)
      return !!declaration && ts.isVariableDeclaration(declaration) && !!declaration.initializer && givenBy(declaration.initializer, env, fn)
    }
    if (ts.isPropertyAccessExpression(inner) && ts.isIdentifier(inner.expression)) return givenBy(inner.expression, env, fn)
    if (ts.isObjectLiteralExpression(inner)) return inner.properties.some((property) => ts.isSpreadAssignment(property) && givenBy(property.expression, env, fn))
    if (ts.isTemplateExpression(inner)) return !!inner.templateSpans[0] && givenBy(inner.templateSpans[0].expression, env, fn)
    return false
  }
  for (const [index, call] of clientCalls.entries()) {
    if (index % CALLS_A_CHECKER === CALLS_A_CHECKER - 1) renew()
    if (/\/lib\/api\/client\.ts$/.test(call.getSourceFile().fileName)) continue
    record(call, enclosing(call), NONE, place(call), 0)
  }
  // A request made ready in one place and sent in another: `{ method, path, body }`.
  for (const node of ready) {
    const own = (name: string): ts.Expression | undefined => node.properties.filter(ts.isPropertyAssignment).find((entry) => entry.name.getText() === name)?.initializer
    const [path, method] = [own('path')!, own('method')]
    const paths = pathsOf(path, NONE).filter((entry) => entry.startsWith('/'))
    const methods = method ? pathsOf(method, NONE) : ['POST']
    const whole = shapeOf(node, NONE)
    for (const one of whole.t === 'either' ? whole.of : [whole]) if (one.t === 'object' && paths.length > 0) asks.push({ to: methods.flatMap((entry) => paths.map((to) => ({ method: entry, path: to }))), query: partOf(one, 'query'), body: methods.includes('GET') ? null : partOf(one, 'body'), at: place(node) })
  }
  // A plain link to the API, for a download or a picture: `/api/files/…` (the web's own way in; the route has no `/api`).
  for (const node of links) for (const path of pathsOf(node, NONE)) if (path.startsWith('/api/') && path !== '/api/') asks.push({ to: [{ method: 'GET', path: path.slice('/api'.length) }], query: null, body: null, at: place(node) })
  // What the floor keeps for later: `queue.enqueue(kind, payload)`.
  for (const call of calledAs.get('enqueue') ?? []) if (ts.isPropertyAccessExpression(call.expression) && call.arguments.length > 1) record(call, enclosing(call), NONE, place(call), 0)
  return asks
}
