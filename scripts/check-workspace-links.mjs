#!/usr/bin/env node
/**
 * Guard: a link inside the advertising pages keeps the business (`/w/<id>/…`).
 *
 * ── Why this exists (2026-12-24) ────────────────────────────────────────────────────────────────────────────────────
 * The business is part of the address. For an address without one, `apps/web/src/proxy.ts` reads the business from the
 * page the person came from. A link with `target="_blank" rel="noopener noreferrer"` sends no such page, so a plain
 * `<a href="/marketing/ads/campaigns/…">` opened the business picker instead of the campaign: "Open" on every row of the
 * Ad Manager, the hourly plan's name, "View all changes", the ad group of a suggestion. The same link in the same tab
 * works, but only by a second trip through the server and a full page load.
 *
 * ── The rule ────────────────────────────────────────────────────────────────────────────────────────────────────────
 * In the folders below, zero of these (there is no baseline to raise):
 *   · a plain `<a href>` (or a design-system part that draws one) whose address may be one of our pages;
 *   · `next/link`, and `useRouter` / `usePathname` of `next/navigation` — they do not know the business;
 *   · `window.open`, `location.assign / replace / href =` to one of our pages;
 *   · `redirect()` / `permanentRedirect()` to one of our pages without the business;
 *   · an `href` in the items of a design-system Menu, and EntityLinks / EntityPath / link Tabs without `linkAs`.
 * What to use: `Link` from `@/lib/workspaces/Link`; `useRouter` from `@/lib/workspaces/navigation`; and for an address the
 * design system draws itself, `workspaceHref(…)` (in the ads pages: `inBusiness(…)`, app/marketing/ads/_shared/inBusiness.ts).
 *
 * An address the check cannot read (a variable, a function's answer) counts as one of our pages: hand it to `Link`, which
 * leaves every other site alone. A plain link that really goes elsewhere through a variable is named in EXTERNAL.
 *
 *   node scripts/check-workspace-links.mjs --check       # exit 1 on a link that loses the business
 *   node scripts/check-workspace-links.mjs --self-test   # proves it fails when it should
 *   node scripts/check-workspace-links.mjs --all         # report only: the same reading of every page of the web app
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
const APP = 'apps/web/src/app'
/** The advertising pages, the older ones too. A folder that is gone fails the check: take it out of the list on purpose. */
const SCOPE = ['marketing/ads', 'marketing/advertising', 'marketing/analytics', 'marketing/automation', 'marketing/automation-os', 'marketing/budgets', 'settings/advertising'].map((d) => `${APP}/${d}`)

/** Plain links that leave Nexus through a variable: file → the expression, and where it goes. */
const EXTERNAL = {
  'apps/web/src/app/marketing/ads/_shell/AdsSidebar.tsx': { 'it.external': 'a menu row to another site' },
  'apps/web/src/app/marketing/ads/google/GoogleDisapprovalsTab.tsx': { help: "Google's own help page" },
}

/** These add the business (or are the API's address). */
const SAFE_CALLS = new Set(['workspaceHref', 'inBusiness', 'getBackendUrl', 'API'])
/** Another site, the same page, the API, or an address that carries the business already. */
const SAFE_TEXT = /^(?:$|#|\?|[a-z][a-z0-9+.-]*:|\/\/|\/w\/|\/(?:api|backend|_next)(?:[/?#]|$))/i
const ALWAYS_LINKS = new Set(['EntityLinks', 'EntityPath'])
const LINK_COLUMNS = new Set(['entityLinksColumn', 'entityPathColumn'])

/** Every link in one file's text that would lose the business. */
function findings(file, text, external = {}) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const out = []
  const src = (n) => n.getText(sf)
  const add = (n, why) => out.push({ line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, why, text: src(n).replace(/\s+/g, ' ').slice(0, 110) })

  const from = new Map() // local name → the module it comes from
  const consts = new Map() // a name → every value a `const` of that name has in this file
  const collect = (n) => {
    if (ts.isImportDeclaration(n) && n.importClause && !n.importClause.isTypeOnly) {
      const module = n.moduleSpecifier.text
      if (n.importClause.name) from.set(n.importClause.name.text, module)
      const named = n.importClause.namedBindings
      if (named && ts.isNamedImports(named)) for (const e of named.elements) from.set(e.name.text, module)
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.getCombinedNodeFlags(n) & ts.NodeFlags.Const)) {
      consts.set(n.name.text, [...(consts.get(n.name.text) ?? []), n.initializer])
    }
    ts.forEachChild(n, collect)
  }
  collect(sf)

  const callee = (n) => (ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '')
  const nothing = (n) => n.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(n) && n.text === 'undefined')
  /** True when the address cannot be one of our pages without its business. */
  const safe = (n, depth = 0) => {
    if (!n || nothing(n)) return true
    if (depth > 6) return false
    const next = (x) => safe(x, depth + 1)
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isJsxExpression(n)) return next(n.expression)
    if (ts.isStringLiteralLike(n)) return SAFE_TEXT.test(n.text)
    if (ts.isTemplateExpression(n)) return n.head.text ? SAFE_TEXT.test(n.head.text) : next(n.templateSpans[0].expression) && !nothing(n.templateSpans[0].expression)
    if (ts.isConditionalExpression(n)) return next(n.whenTrue) && next(n.whenFalse)
    if (ts.isBinaryExpression(n)) {
      if (n.operatorToken.kind === ts.SyntaxKind.PlusToken) return next(n.left)
      if (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return next(n.right)
      if (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken) return next(n.left) && next(n.right)
      return false
    }
    if (ts.isCallExpression(n)) return SAFE_CALLS.has(callee(n)) || /^URL\.createObjectURL$/.test(src(n.expression))
    if (external[src(n)]) return true
    if (ts.isIdentifier(n) && consts.has(n.text)) return consts.get(n.text).every(next)
    return false
  }

  const attr = (el, name) => el.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === name)
  const drawn = (module) => /^@\/design-system\b|^@nexus\/ui\b/.test(module ?? '')
  /** Every `href:` in here that would lose the business. Items handed to a workspace link are not looked at. */
  const hrefsIn = (n, why) => {
    if (ts.isPropertyAssignment(n) && src(n.name) === 'href' && !safe(n.initializer)) add(n, why)
    if (ts.isShorthandPropertyAssignment(n) && n.name.text === 'href' && !safe(n.name)) add(n, why)
    ts.forEachChild(n, (c) => hrefsIn(c, why))
  }
  const MENU = 'a menu item is a plain link: put the business in front (`inBusiness(…)`)'

  const visit = (n) => {
    if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) {
      const module = n.moduleSpecifier.text
      if (module === 'next/link') add(n, '`next/link` drops the business: use `Link` from `@/lib/workspaces/Link`')
      const named = n.importClause?.namedBindings
      if (module === 'next/navigation' && named && ts.isNamedImports(named)) {
        for (const e of named.elements) if (['useRouter', 'usePathname'].includes((e.propertyName ?? e.name).text)) add(e, `\`${(e.propertyName ?? e.name).text}\` of next/navigation does not know the business: use the one from \`@/lib/workspaces/navigation\``)
      }
    }
    if (ts.isJsxOpeningLikeElement(n)) {
      const tag = src(n.tagName)
      const linked = attr(n, 'linkAs') || attr(n, 'LinkComponent') || n.attributes.properties.some(ts.isJsxSpreadAttribute)
      const href = attr(n, 'href')
      if (tag === 'a' && href && !safe(href.initializer)) add(href, 'a plain `<a>` does not keep the business: use `Link` from `@/lib/workspaces/Link`')
      if (drawn(from.get(tag))) {
        if (href && !linked && !safe(href.initializer)) add(href, `\`${tag}\` draws a plain link: pass \`linkAs\`, or put the business in front (\`inBusiness(…)\`)`)
        if (ALWAYS_LINKS.has(tag) && !linked) add(n.tagName, `\`${tag}\` without \`linkAs\` uses next/link, which drops the business`)
        const items = attr(n, 'items')
        if (tag === 'Menu' && items) hrefsIn(items, MENU)
        const tabs = attr(n, 'tabs') ?? attr(n, 'metrics')
        if (tabs && !linked) hrefsIn(tabs, `the links of \`${tag}\` drop the business without \`linkAs\``)
      }
    }
    // The ⋯ menu of a grid row: a function that answers menu items, or a list of them.
    if ((ts.isFunctionLike(n) || ts.isVariableDeclaration(n)) && n.type && /\bMenuItemDef\b/.test(src(n.type))) {
      hrefsIn(ts.isVariableDeclaration(n) ? n.initializer ?? n : n.body ?? n, MENU)
      return
    }
    if (ts.isCallExpression(n)) {
      const what = src(n.expression)
      const target = n.arguments[0]
      if (/^(?:window|globalThis|self)\.open$/.test(what) && !safe(target)) add(n, '`window.open` to a page without its business: use `workspaceHref(…)`')
      if (/(?:^|\.)location\.(?:assign|replace)$/.test(what) && !safe(target)) add(n, `\`${what}\` to a page without its business: use \`useRouter\` from \`@/lib/workspaces/navigation\``)
      if (ts.isIdentifier(n.expression) && ['redirect', 'permanentRedirect'].includes(what) && /navigation$/.test(from.get(what) ?? '') && !safe(target)) add(n, 'a redirect without the business: `workspaceHref((await headers()).get(\'x-nexus-page-workspace\'), …)`')
      if (ts.isIdentifier(n.expression) && LINK_COLUMNS.has(what) && n.arguments.length && !/\blinkAs\b/.test(src(n))) add(n.expression, `\`${what}\` without \`linkAs\` uses next/link, which drops the business`)
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && /(?:^|\.)location(?:\.href)?$/.test(src(n.left)) && !safe(n.right)) add(n, 'the address is set without the business: use `useRouter` from `@/lib/workspaces/navigation`')
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* sources(p)
    else if (/\.tsx?$/.test(name) && !/\.(?:vitest\.)?test\.tsx?$|\.d\.ts$/.test(name)) yield p
  }
}
const scan = (dirs) => dirs.flatMap((dir) => [...sources(join(ROOT, dir))].flatMap((path) => {
  const file = relative(ROOT, path)
  return findings(file, readFileSync(path, 'utf8'), EXTERNAL[file]).map((f) => ({ file, ...f }))
}))

if (process.argv.includes('--self-test')) {
  const cases = [
    // [name, code, how many findings]
    ['plain link', `<a href="/marketing/ads/campaigns">x</a>`, 1],
    ['new tab, template', '<a href={`/marketing/ads/campaigns/${id}`} target="_blank" rel="noreferrer">x</a>', 1],
    ['an address the check cannot read', '<a href={builderHref(r.id)}>x</a>', 1],
    ['one side of a choice', `<a href={ok ? 'https://example.test' : '/marketing/ads'}>x</a>`, 1],
    ['a name for a page', `const go = '/marketing/ads'; export const C = () => <a href={go}>x</a>`, 1],
    ['next/link', `import Link from 'next/link'`, 1],
    ['next router', `import { useRouter, useSearchParams } from 'next/navigation'`, 1],
    ['window.open', `window.open('/marketing/ads/changelog', '_blank')`, 1],
    ['location', `window.location.assign(r.href); window.location.href = '/marketing/ads'`, 2],
    ['redirect', `import { redirect } from 'next/navigation'; redirect('/marketing/ads/dashboard')`, 1],
    ['menu items', `import { Menu } from '@/design-system/components'; const M = () => <Menu items={[{ id: 'a', label: 'A', href: '/marketing/ads' }]} />`, 1],
    ['row menu', 'function items(r: Row): MenuItemDef[] { return [{ id: "a", label: "A", href: `${r.href}?tab=x` }] }', 1],
    ['entity link', `import { EntityLinks } from '@/design-system/components'; const M = () => <EntityLinks items={rows} />`, 1],
    ['link tabs', `import { Tabs } from '@/design-system/components'; const M = () => <Tabs tabs={[{ id: 'a', label: 'A', href: '/marketing/ads' }]} />`, 1],
    ['column', `entityPathColumn('path', { header: 'Path' })`, 1],
    // Fine.
    ['another site', `<a href="https://example.test/x" target="_blank" rel="noreferrer">x</a>`, 0],
    ['same page', '<><a href="#part">x</a><a href={`?view=${v}`}>x</a><a>x</a></>', 0],
    ['the API', '<a href={`${getBackendUrl()}/api/advertising/x`} target="_blank">x</a>', 0],
    ['with the business', `<><a href={workspaceHref(id, '/marketing/ads')}>x</a><a href={inBusiness(r.href)}>x</a></>`, 0],
    ['workspace link', `import Link from '@/lib/workspaces/Link'; const M = () => <Link href="/marketing/ads">x</Link>`, 0],
    ['workspace router', `import { useRouter } from '@/lib/workspaces/navigation'; router.push('/marketing/ads')`, 0],
    ['redirect with the business', `import { redirect } from 'next/navigation'; redirect(workspaceHref(id, '/marketing/ads'))`, 0],
    ['menu with the business', `import { Menu } from '@/design-system/components'; const M = () => <Menu items={[{ id: 'a', label: 'A', href: inBusiness('/marketing/ads') }]} />`, 0],
    ['entity link with linkAs', `import { EntityLinks } from '@/design-system/components'; const M = () => <EntityLinks items={rows} linkAs={Link} />`, 0],
    ['a download', `a.href = URL.createObjectURL(blob); window.location.href = \`\${getBackendUrl()}/api/x.csv\``, 0],
  ]
  const wrong = cases.filter(([, code, want]) => findings('self-test.tsx', code).length !== want)
  for (const [name, code, want] of wrong) console.error(`✗ ${name}: expected ${want}, found ${findings('self-test.tsx', code).length}`)
  if (wrong.length) { console.error('✗ self-test FAILED'); process.exit(1) }
  console.log(`✓ self-test passed (${cases.length} cases): the check fails when it should, and only then.`)
  process.exit(0)
}

const all = process.argv.includes('--all')
const missing = SCOPE.filter((d) => !existsSync(join(ROOT, d)))
if (missing.length) { console.error(`✗ check-workspace-links: folder(s) not found: ${missing.join(', ')}. Take a folder that is gone out of SCOPE.`); process.exit(2) }
const found = scan(all ? ['apps/web/src'] : SCOPE)
if (all) {
  for (const f of found) console.log(`${f.file}:${f.line}  ${f.text}\n    ${f.why}`)
  console.log(`\n${found.length} link(s) in the web app may lose the business (a report: only the advertising pages are held to zero).`)
  process.exit(0)
}
if (found.length) {
  console.error(`❌ ${found.length} link(s) in the advertising pages lose the business and can open the business picker:`)
  for (const f of found) console.error(`   ${f.file}:${f.line}  ${f.text}\n      ${f.why}`)
  process.exit(1)
}
console.log(`✓ every link in the advertising pages keeps the business (${SCOPE.length} folders)`)
