import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { IMAGES, askedOf, makeLive, repositoryOf } from './live-file.mjs'

/** The file LIVE: exactly what the server reads, and never an image that is missing or is another one than was pushed. */
const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const PROJECT = 'Some-Owner/some-project'
const print = (letter) => `sha256:${letter.repeat(64)}`
const HELD = { 'factory-api': print('a'), 'factory-migrate': print('b'), 'factory-web': print('c') }
const root = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url))

/** ghcr.io and GitHub, made up: `held` what the registry holds, `written` what the push jobs wrote down (null: GitHub does not answer). */
function world({ held = HELD, written = HELD, app = 'github-actions', conclusion = 'success' } = {}) {
  const asked = []
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
  const fetch = async (url, options = {}) => {
    asked.push(url)
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname === 'ghcr.io') {
      if (pathname === '/token') return json({ token: 't' })
      assert.equal(options.method, 'HEAD')
      const [, image] = /^\/v2\/some-owner\/([a-z-]+)\/manifests\/sha-0123456789$/.exec(pathname)
      return held[image] ? new Response(null, { status: 200, headers: { 'docker-content-digest': held[image] } }) : new Response(null, { status: 404 })
    }
    assert.equal(hostname, 'api.github.com')
    assert.ok(pathname.startsWith('/repos/Some-Owner/some-project/'), pathname)
    if (written === null) return json({ message: 'rate limited' }, 403)
    const name = searchParams.get('check_name')
    if (name) return json({ check_runs: [{ id: IMAGES.indexOf(name.replace(' push', '')) + 1, app: { slug: app }, conclusion }] })
    const image = IMAGES[Number(/check-runs\/(\d+)\//.exec(pathname)[1]) - 1]
    return json(written[image] ? [{ title: 'fingerprint', message: `${image} ${written[image]}` }, { title: 'Node 20', message: 'something else' }] : [])
  }
  return { fetch, asked }
}

test('the five lines, and the server reads them as a build', async () => {
  const made = await makeLive(world().fetch, PROJECT, [COMMIT, 'quiet'])
  assert.equal(made.text, `commit ${COMMIT}\nwhen quiet\nfactory-api ${print('a')}\nfactory-migrate ${print('b')}\nfactory-web ${print('c')}\n`)
  assert.deepEqual(made.notCompared, [])
  // auto.sh's own reader, cut out of the script, on this very text; it asks first which commit main is at.
  const auto = readFileSync(root('infra/factory/server/auto.sh'), 'utf8')
  const reader = /^read_live\(\) \{[\s\S]*?^\}/m.exec(auto)
  assert.ok(reader, 'auto.sh has no read_live any more')
  const read = (text) => execFileSync('bash', ['-c', `main_now() { echo ${COMMIT}; }; get() { cat; }; files=x; ${reader[0]}\nread_live; echo "$? $commit $when$images"`], { input: text, encoding: 'utf8' }).trim()
  assert.equal(read(made.text), `0 ${COMMIT} quiet factory-api@${print('a')} factory-migrate@${print('b')} factory-web@${print('c')}`)
  assert.match(read(made.text.replace('when quiet', 'when quiet # tonight')), /^1 /)
})

test('an image that is not there, or is another one than was pushed: no file', async () => {
  const missing = await makeLive(world({ held: { ...HELD, 'factory-web': undefined } }).fetch, PROJECT, [COMMIT, 'now'])
  assert.equal(missing.text, undefined)
  assert.match(missing.problem, /no image factory-web:sha-0123456789/)
  const other = await makeLive(world({ held: { ...HELD, 'factory-api': print('f') } }).fetch, PROJECT, [COMMIT, 'now'])
  assert.equal(other.text, undefined)
  assert.match(other.problem, /factory-api: the image on ghcr\.io is not the one that was pushed/)
})

test('nothing to compare with is said, not hidden: an older build, a silent GitHub, a run that is not of GitHub Actions or failed', async () => {
  for (const [how, answered] of [[{ written: {} }, true], [{ written: null }, false], [{ app: 'somebody' }, true], [{ conclusion: 'failure' }, true]]) {
    const made = await makeLive(world(how).fetch, PROJECT, [COMMIT, 'now'])
    assert.ok(made.text)
    assert.deepEqual([made.notCompared, made.answered], [IMAGES, answered])
  }
})

test('a short commit, another word, one word too many: nothing is asked', async () => {
  for (const args of [[], ['0123456789', 'now'], [COMMIT.toUpperCase(), 'now'], [COMMIT], [COMMIT, 'later'], [COMMIT, 'now', 'please']]) {
    const { fetch, asked } = world()
    assert.ok(askedOf(args).problem, args.join(' '))
    assert.ok((await makeLive(fetch, PROJECT, args)).problem)
    assert.deepEqual(asked, [])
  }
})

test('the push job writes down what this script looks for, and only it may write an image', () => {
  const workflow = readFileSync(root('.github/workflows/factory-images.yml'), 'utf8')
  assert.match(workflow, /name: factory-\$\{\{ matrix\.image \}\} push\n/)
  assert.match(workflow, /::notice title=fingerprint::\$NAME \$digest/)
  const [head, build, push] = workflow.split(/^ {2}(?=build:|push:\n {4}name)/m)
  assert.doesNotMatch(head, /packages: write$/m)
  assert.doesNotMatch(build, /packages:/)
  assert.match(build, /persist-credentials: false/)
  assert.match(push, /if: github\.ref == 'refs\/heads\/main'/)
  assert.match(push, /permissions:\n {6}packages: write\n/)
  assert.doesNotMatch(push, /actions\/checkout/)
})

test('the project is the one of this copy: GitHub says it, else git', () => {
  for (const remote of ['https://github.com/Some-Owner/some-project.git\n', 'git@github.com:Some-Owner/some-project.git', 'http://proxy@127.0.0.1:1234/git/Some-Owner/some-project']) assert.equal(repositoryOf(undefined, remote), PROJECT)
  assert.equal(repositoryOf('Other/one', 'https://github.com/Some-Owner/some-project'), 'Other/one')
  assert.equal(repositoryOf('', ''), null)
})
