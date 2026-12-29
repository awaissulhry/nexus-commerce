#!/usr/bin/env node
/**
 * live-file — writes infra/factory/server/LIVE: the build that the Owner's server puts in by itself (infra/factory/server/README.md says what its
 * lines mean, auto.sh beside it reads them). It asks ghcr.io for the fingerprint of the three images of the commit, and compares each with the one
 * that the push job of .github/workflows/factory-images.yml wrote down (a notice on its run). An image that is not there, or that is another one
 * than was pushed, writes nothing: exit 1.
 *
 *   node scripts/factory/live-file.mjs <the commit, all 40 characters> now|quiet
 *
 *   now     the server takes it within ten minutes
 *   quiet   only between 20:00 and 03:00 UTC
 *
 * It only writes the file. Before it: the whole test of the factory was green on exactly this commit. After it: a pull request of its own.
 *
 * "not compared" is said, and the file is still written: a build of before the push job wrote its fingerprints, or a GitHub that did not answer.
 * Set GITHUB_TOKEN when GitHub says that it was asked too often. Behind a proxy: NODE_USE_ENV_PROXY=1.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const IMAGES = ['factory-api', 'factory-migrate', 'factory-web']
const MANIFESTS = ['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json', 'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'].join(', ')
const FINGERPRINT = /^sha256:[0-9a-f]{64}$/

/** What was asked for, or why it is not right. */
export function askedOf(args) {
  const [commit, when, ...more] = args
  if (more.length > 0 || !/^[0-9a-f]{40}$/.test(commit ?? '')) return { problem: 'Name the whole commit: 40 characters, 0-9 and a-f.' }
  if (when !== 'now' && when !== 'quiet') return { problem: 'Say when: now, or quiet.' }
  return { commit, when }
}

/** "owner/name" of this copy's own project: GITHUB_REPOSITORY, else git's remote "origin"; null: neither says it. */
export function repositoryOf(said, remote) {
  const found = /([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(said || remote.trim())
  return found ? `${found[1]}/${found[2]}` : null
}

/** The file, in the exact form auto.sh reads: five lines, nothing after a word. */
export const liveOf = ({ commit, when, fingerprints }) => [`commit ${commit}`, `when ${when}`, ...IMAGES.map((image) => `${image} ${fingerprints[image]}`), ''].join('\n')

/** The fingerprint ghcr.io holds for the image of this commit; null: there is none. */
export async function fingerprintOf(fetch, repository, image, commit) {
  // Image names are lower case; an owner's name may not be.
  const name = `${repository.split('/')[0].toLowerCase()}/${image}`
  const asked = await fetch(`https://ghcr.io/token?scope=repository:${name}:pull`)
  if (!asked.ok) throw new Error(`ghcr.io does not let ${image} be read (${asked.status})`)
  const { token } = await asked.json()
  const answer = await fetch(`https://ghcr.io/v2/${name}/manifests/sha-${commit.slice(0, 10)}`, { method: 'HEAD', headers: { authorization: `Bearer ${token}`, accept: MANIFESTS } })
  if (answer.status === 404) return null
  const fingerprint = answer.headers.get('docker-content-digest')
  if (!answer.ok || !FINGERPRINT.test(fingerprint ?? '')) throw new Error(`ghcr.io gave no fingerprint of ${image} (${answer.status})`)
  return fingerprint
}

/** What the push job wrote down for this commit: { image: fingerprint }; an image it said nothing of is not there. `null`: GitHub did not answer. */
export async function writtenDown(fetch, repository, commit, token) {
  const get = async (path) => {
    const answer = await fetch(`https://api.github.com/repos/${repository}/${path}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'live-file', ...(token ? { authorization: `Bearer ${token}` } : {}) } })
    if (!answer.ok) throw new Error(`GitHub: ${answer.status}`)
    return answer.json()
  }
  try {
    const said = {}
    for (const image of IMAGES) {
      // The newest run of each push job; only GitHub's own Actions can write there under this name.
      const { check_runs: runs } = await get(`commits/${commit}/check-runs?check_name=${encodeURIComponent(`${image} push`)}&filter=latest&per_page=100`)
      const run = runs.filter((entry) => entry.app?.slug === 'github-actions' && entry.conclusion === 'success').sort((a, b) => b.id - a.id)[0]
      if (!run) continue
      for (const note of await get(`check-runs/${run.id}/annotations?per_page=100`)) {
        const [name, fingerprint] = note.title === 'fingerprint' ? note.message.trim().split(' ') : []
        if (name === image && FINGERPRINT.test(fingerprint ?? '')) said[image] = fingerprint
      }
    }
    return said
  } catch {
    return null
  }
}

/** Everything but the file itself: its text, or why there is none; and what was not compared. */
export async function makeLive(fetch, repository, args, token) {
  const asked = askedOf(args)
  if (asked.problem) return asked
  if (!repository) return { problem: 'Which project? Set GITHUB_REPOSITORY to owner/name.' }
  const fingerprints = {}
  for (const image of IMAGES) {
    const fingerprint = await fingerprintOf(fetch, repository, image, asked.commit)
    if (fingerprint === null) return { problem: `There is no image ${image}:sha-${asked.commit.slice(0, 10)} on ghcr.io.` }
    fingerprints[image] = fingerprint
  }
  const written = await writtenDown(fetch, repository, asked.commit, token)
  const other = IMAGES.filter((image) => written?.[image] && written[image] !== fingerprints[image])
  if (other.length > 0) return { problem: `${other.join(', ')}: the image on ghcr.io is not the one that was pushed for this commit. Do not put it in.\n${other.map((image) => `  pushed ${written[image]}\n  there  ${fingerprints[image]}`).join('\n')}` }
  return { text: liveOf({ ...asked, fingerprints }), notCompared: IMAGES.filter((image) => !written?.[image]), answered: written !== null }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = fileURLToPath(new URL('../../infra/factory/server/LIVE', import.meta.url))
  let remote = ''
  try {
    remote = execFileSync('git', ['-C', fileURLToPath(new URL('.', import.meta.url)), 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    // No git here: GITHUB_REPOSITORY says it.
  }
  const made = await makeLive(fetch, repositoryOf(process.env.GITHUB_REPOSITORY, remote), process.argv.slice(2), process.env.GITHUB_TOKEN).catch((error) => ({ problem: `${error.message}${error.cause ? ` (${error.cause.message ?? error.cause})` : ''}` }))
  if (made.problem) {
    console.error(`live-file: nothing is written. ${made.problem}`)
    process.exit(1)
  }
  writeFileSync(file, made.text)
  console.log(`infra/factory/server/LIVE:\n${readFileSync(file, 'utf8').replace(/^(?=.)/gm, '  ')}`)
  if (made.notCompared.length === 0) console.log('Each fingerprint is the one that was pushed for this commit.')
  else console.log(`NOT COMPARED with what was pushed: ${made.notCompared.join(', ')} (${made.answered ? 'the run wrote no fingerprint down' : 'GitHub did not answer'}).`)
}
