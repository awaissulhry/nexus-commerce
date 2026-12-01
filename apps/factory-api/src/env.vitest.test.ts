import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { FACTORY_ENV_FILE, LOCAL_COOKIE_SECRET, LOCAL_PIN_PEPPER, loadFactoryEnv, parseFactoryEnv, readFactoryVariables } from './env'

const LOCAL = {
  FACTORY_ENV: 'local',
  FACTORY_DATABASE_URL: 'postgresql://postgres@127.0.0.1:5442/factory_w9_01',
  FACTORY_REDIS_URL: 'redis://127.0.0.1:6399',
  FACTORY_QUEUE_PREFIX: 'w9_01',
}
const REMOTE_DATABASE = 'postgresql://factory_runtime:hunter2@db.example.com:5432/factory'
const REMOTE_REDIS = 'redis://default:hunter2@cache.example.com:6379'
const RAILWAY = {
  FACTORY_ENV: 'production',
  FACTORY_DATABASE_URL: REMOTE_DATABASE,
  FACTORY_REDIS_URL: REMOTE_REDIS,
  FACTORY_WEB_ORIGIN: 'https://factory.example.com',
  FACTORY_COOKIE_SECRET: 'a-random-secret-of-at-least-thirty-two-chars',
  FACTORY_PIN_PEPPER: 'a-made-up-pin-pepper-of-at-least-thirty-two-chars',
  FACTORY_KMS_KEY_ID: 'arn:aws:kms:eu-south-1:000000000000:key/00000000-0000-0000-0000-000000000000',
  FACTORY_AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
  FACTORY_AWS_SECRET_ACCESS_KEY: 'not-a-real-secret-access-key-for-tests',
  FACTORY_TRUSTED_PROXIES: 'private',
}
/** A made-up master key (32 bytes of 0x01), never a real one. */
const TEST_MASTER_KEY = Buffer.alloc(32, 1).toString('base64')
/** GOLIVE: a real server on a machine of the Owner's own (the compose network's host names, made-up secrets). */
const OWN_SERVER = {
  FACTORY_ENV: 'own-server',
  FACTORY_DATABASE_URL: 'postgresql://factory_app:made-up@postgres:5432/factory',
  FACTORY_REDIS_URL: 'redis://redis:6379',
  FACTORY_WEB_ORIGIN: 'https://factory.example.com',
  FACTORY_COOKIE_SECRET: 'a-random-secret-of-at-least-thirty-two-chars',
  FACTORY_PIN_PEPPER: 'a-made-up-pin-pepper-of-at-least-thirty-two-chars',
  FACTORY_TRUSTED_PROXIES: 'private',
  FACTORY_SECRETS_MASTER_KEY: TEST_MASTER_KEY,
  FACTORY_LOCAL_FILES_DIR: '/srv/factory/files',
}

const folders: string[] = []
function variablesFile(content: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'factory-env-'))
  folders.push(folder)
  const file = join(folder, 'variables')
  writeFileSync(file, content)
  return file
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('the env file', () => {
  it('is apps/factory-api/.env, never the repository root', () => {
    const workspace = dirname(dirname(fileURLToPath(import.meta.url)))
    expect(FACTORY_ENV_FILE).toBe(join(workspace, '.env'))
    expect(workspace.endsWith(join('apps', 'factory-api'))).toBe(true)
  })

  it('takes only FACTORY_ variables from the file, and the process environment wins', () => {
    const file = variablesFile(
      [
        'FACTORY_ENV=local',
        'FACTORY_PORT=8191',
        'DATABASE_URL=postgresql://prod.example.com/nexus',
        'REDIS_URL=redis://prod.example.com',
        'SECRET_KEY=x',
      ].join('\n'),
    )
    const variables = readFactoryVariables({ file, processEnv: { FACTORY_PORT: '8192', PATH: '/bin' } })
    expect(variables).toEqual({ FACTORY_ENV: 'local', FACTORY_PORT: '8192' })
  })

  it('works without a file (Railway sets the variables in the process)', () => {
    const variables = readFactoryVariables({ file: join(tmpdir(), 'factory-env-missing', 'variables'), processEnv: LOCAL })
    expect(variables).toEqual(LOCAL)
  })
})

describe('refusals', () => {
  it('refuses a missing FACTORY_ENV', () => {
    const { FACTORY_ENV: _unused, ...rest } = LOCAL
    expect(() => parseFactoryEnv(rest, undefined)).toThrow(/FACTORY_ENV/)
  })

  it('refuses an unknown FACTORY_ENV', () => {
    expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_ENV: 'dev' }, undefined)).toThrow(/FACTORY_ENV/)
  })

  it('never falls back to the unprefixed Commerce variables', () => {
    const file = variablesFile('FACTORY_ENV=local\nDATABASE_URL=postgresql://127.0.0.1/x\nREDIS_URL=redis://127.0.0.1')
    expect(() => loadFactoryEnv({ file, processEnv: {} })).toThrow(/FACTORY_DATABASE_URL/)
  })

  it.each(['local', 'test'])('refuses a remote database with FACTORY_ENV=%s, without printing the password', (name) => {
    const run = () => parseFactoryEnv({ ...LOCAL, FACTORY_ENV: name, FACTORY_DATABASE_URL: REMOTE_DATABASE }, undefined)
    expect(run).toThrow(/FACTORY_DATABASE_URL points at db\.example\.com:5432\/factory/)
    expect(run).not.toThrow(/hunter2/)
  })

  it.each(['local', 'test'])('refuses a remote Redis with FACTORY_ENV=%s', (name) => {
    expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_ENV: name, FACTORY_REDIS_URL: REMOTE_REDIS }, undefined)).toThrow(
      /FACTORY_REDIS_URL points at cache\.example\.com:6379/,
    )
  })

  it('refuses a host parameter that sends a loopback URL elsewhere', () => {
    const url = 'postgresql://postgres@127.0.0.1:5442/factory_test?host=db.example.com'
    expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_DATABASE_URL: url }, undefined)).toThrow(/loopback/)
  })

  it.each(['production', 'staging'])('refuses FACTORY_ENV=%s off Railway', (name) => {
    const variables = { FACTORY_ENV: name, FACTORY_DATABASE_URL: REMOTE_DATABASE, FACTORY_REDIS_URL: REMOTE_REDIS }
    expect(() => parseFactoryEnv(variables, undefined)).toThrow(/runs only on Railway/)
    expect(() => parseFactoryEnv(variables, '')).toThrow(/runs only on Railway/)
  })

  it.each(['production', 'staging'])('refuses FACTORY_ENV=%s without an https web origin', (name) => {
    const { FACTORY_WEB_ORIGIN: _unused, ...rest } = RAILWAY
    expect(() => parseFactoryEnv({ ...rest, FACTORY_ENV: name }, 'production')).toThrow(/FACTORY_WEB_ORIGIN must be set/)
    expect(() => parseFactoryEnv({ ...RAILWAY, FACTORY_ENV: name, FACTORY_WEB_ORIGIN: 'http://factory.example.com' }, 'production')).toThrow(
      /https origin/,
    )
  })

  it('refuses a web origin with a path, a trailing slash or another scheme', () => {
    for (const origin of ['https://factory.example.com/', 'https://factory.example.com/app', 'ftp://factory.example.com', 'factory.example.com']) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_WEB_ORIGIN: origin }, undefined), origin).toThrow(/FACTORY_WEB_ORIGIN/)
    }
  })

  it.each(['production', 'staging'])('refuses FACTORY_ENV=%s without a real cookie secret', (name) => {
    const { FACTORY_COOKIE_SECRET: _unused, ...rest } = RAILWAY
    for (const variables of [rest, { ...RAILWAY, FACTORY_COOKIE_SECRET: 'short' }, { ...RAILWAY, FACTORY_COOKIE_SECRET: LOCAL_COOKIE_SECRET }]) {
      expect(() => parseFactoryEnv({ ...variables, FACTORY_ENV: name }, 'production')).toThrow(/FACTORY_COOKIE_SECRET/)
    }
  })

  it.each(['production', 'staging'])('refuses FACTORY_ENV=%s without a real PIN pepper (or with a weak previous one)', (name) => {
    const { FACTORY_PIN_PEPPER: _unused, ...rest } = RAILWAY
    for (const variables of [
      rest,
      { ...RAILWAY, FACTORY_PIN_PEPPER: 'a-short-pin-pepper-1' },
      { ...RAILWAY, FACTORY_PIN_PEPPER: LOCAL_PIN_PEPPER },
      { ...RAILWAY, FACTORY_PIN_PEPPER_PREVIOUS: LOCAL_PIN_PEPPER },
    ]) {
      expect(() => parseFactoryEnv({ ...variables, FACTORY_ENV: name }, 'production')).toThrow(/FACTORY_PIN_PEPPER/)
    }
    expect(parseFactoryEnv({ ...RAILWAY, FACTORY_ENV: name, FACTORY_PIN_PEPPER_PREVIOUS: 'an-older-made-up-pin-pepper-of-32-chars' }, 'production').FACTORY_PIN_PEPPER).toBe(RAILWAY.FACTORY_PIN_PEPPER)
  })

  it.each(['local', 'test'])('refuses FACTORY_ENV=%s without its own queue prefix (the local Redis is shared)', (name) => {
    const { FACTORY_QUEUE_PREFIX: _unused, ...rest } = LOCAL
    expect(() => parseFactoryEnv({ ...rest, FACTORY_ENV: name }, undefined)).toThrow(/FACTORY_QUEUE_PREFIX is required with FACTORY_ENV=/)
    expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_ENV: name, FACTORY_QUEUE_PREFIX: '' }, undefined)).toThrow(/FACTORY_QUEUE_PREFIX is required/)
  })

  it('refuses a queue prefix that is not lower-case letters, digits and underscores', () => {
    for (const prefix of ['W0_12', 'w0-12', '0w', 'w0:12', 'x'.repeat(33)]) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_QUEUE_PREFIX: prefix }, undefined), prefix).toThrow(/FACTORY_QUEUE_PREFIX/)
    }
  })

  // B-W2b-F57: the proxies whose X-Forwarded-For counts, by address; never a hop count, never "trust everything".
  it('refuses trusted proxies that trust everything or are no addresses, in words', () => {
    for (const list of ['*', 'all', '0.0.0.0/0', '::/0', 'localhost', 'loopback none']) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_TRUSTED_PROXIES: list }, undefined), list).toThrow(/FACTORY_TRUSTED_PROXIES: /)
    }
    expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_TRUSTED_PROXIES: '0.0.0.0/0' }, undefined)).toThrow(/never "trust everything"/)
  })

  it('refuses the old hop count (FACTORY_TRUST_PROXY_HOPS), whatever its value', () => {
    for (const hops of ['0', '2']) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_TRUST_PROXY_HOPS: hops }, undefined), hops).toThrow(/FACTORY_TRUST_PROXY_HOPS is gone: name the proxies .* in FACTORY_TRUSTED_PROXIES/)
    }
  })

  it.each(['production', 'staging'])('needs FACTORY_TRUSTED_PROXIES with FACTORY_ENV=%s (none is a choice, unset is not)', (name) => {
    const { FACTORY_TRUSTED_PROXIES: _unused, ...rest } = RAILWAY
    expect(() => parseFactoryEnv({ ...rest, FACTORY_ENV: name }, 'production')).toThrow(/FACTORY_TRUSTED_PROXIES must be set with FACTORY_ENV=/)
    expect(() => parseFactoryEnv({ ...rest, FACTORY_ENV: name, FACTORY_TRUSTED_PROXIES: ' ' }, 'production')).toThrow(/FACTORY_TRUSTED_PROXIES must be set/)
    expect(parseFactoryEnv({ ...rest, FACTORY_ENV: name, FACTORY_TRUSTED_PROXIES: 'none' }, 'production').FACTORY_TRUSTED_PROXIES).toBe('none')
  })

  it('trusts loopback by default locally (the web runs beside the API), and keeps a list that is set', () => {
    expect(parseFactoryEnv(LOCAL, undefined).FACTORY_TRUSTED_PROXIES).toBe('loopback')
    expect(parseFactoryEnv({ ...LOCAL, FACTORY_ENV: 'test' }, undefined).FACTORY_TRUSTED_PROXIES).toBe('loopback')
    expect(parseFactoryEnv({ ...LOCAL, FACTORY_TRUSTED_PROXIES: 'none' }, undefined).FACTORY_TRUSTED_PROXIES).toBe('none')
    expect(parseFactoryEnv({ ...LOCAL, FACTORY_TRUSTED_PROXIES: '10.0.0.5, fd12::/16' }, undefined).FACTORY_TRUSTED_PROXIES).toBe('10.0.0.5, fd12::/16')
  })

  it('refuses a database client count outside 1-64, and leaves it to factory-db when unset', () => {
    for (const clients of ['0', '65', '2.5', 'many']) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_DATABASE_CLIENTS: clients }, undefined), clients).toThrow(/FACTORY_DATABASE_CLIENTS/)
    }
    expect(parseFactoryEnv({ ...LOCAL, FACTORY_DATABASE_CLIENTS: '8' }, undefined).FACTORY_DATABASE_CLIENTS).toBe(8)
    expect(parseFactoryEnv(LOCAL, undefined).FACTORY_DATABASE_CLIENTS).toBeUndefined()
  })

  it.each(['production', 'staging'])('refuses a local master key with FACTORY_ENV=%s, and needs the KMS key and its AWS keys', (name) => {
    expect(() => parseFactoryEnv({ ...RAILWAY, FACTORY_ENV: name, FACTORY_SECRETS_MASTER_KEY: TEST_MASTER_KEY }, 'production')).toThrow(
      /FACTORY_SECRETS_MASTER_KEY \(a local master key\) is refused/,
    )
    for (const key of ['FACTORY_KMS_KEY_ID', 'FACTORY_AWS_ACCESS_KEY_ID', 'FACTORY_AWS_SECRET_ACCESS_KEY'] as const) {
      const { [key]: _unused, ...rest } = RAILWAY
      expect(() => parseFactoryEnv({ ...rest, FACTORY_ENV: name }, 'production'), key).toThrow(new RegExp(`${key} must be set`))
    }
  })

  it.each(['local', 'test'])('refuses KMS and AWS variables with FACTORY_ENV=%s (nothing local reaches AWS)', (name) => {
    for (const key of ['FACTORY_KMS_KEY_ID', 'FACTORY_AWS_ACCESS_KEY_ID', 'FACTORY_AWS_SECRET_ACCESS_KEY'] as const) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_ENV: name, [key]: RAILWAY[key] }, undefined), key).toThrow(new RegExp(`${key} is for staging and production only`))
    }
  })

  it('refuses a master key that is not 32 bytes in base64', () => {
    for (const key of ['short', Buffer.alloc(16, 1).toString('base64'), Buffer.alloc(48, 1).toString('base64'), `${TEST_MASTER_KEY.slice(0, -1)}!`]) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_SECRETS_MASTER_KEY: key }, undefined), key).toThrow(/FACTORY_SECRETS_MASTER_KEY/)
    }
    expect(parseFactoryEnv({ ...LOCAL, FACTORY_SECRETS_MASTER_KEY: TEST_MASTER_KEY }, undefined).FACTORY_SECRETS_MASTER_KEY).toBe(TEST_MASTER_KEY)
  })

  it.each(['production', 'staging'])('refuses the local files folder with FACTORY_ENV=%s (files are on R2 there)', (name) => {
    expect(() => parseFactoryEnv({ ...RAILWAY, FACTORY_ENV: name, FACTORY_LOCAL_FILES_DIR: '/tmp/factory-files' }, 'production')).toThrow(
      /FACTORY_LOCAL_FILES_DIR \(the local file store\) is refused/,
    )
  })

  it('takes the local files folder only as an absolute path', () => {
    expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_LOCAL_FILES_DIR: 'relative/files' }, undefined)).toThrow(/FACTORY_LOCAL_FILES_DIR: must be an absolute path/)
    expect(parseFactoryEnv({ ...LOCAL, FACTORY_LOCAL_FILES_DIR: '/tmp/factory-files' }, undefined).FACTORY_LOCAL_FILES_DIR).toBe('/tmp/factory-files')
    expect(parseFactoryEnv(LOCAL, undefined).FACTORY_LOCAL_FILES_DIR).toBeUndefined()
  })

  // B-W2b-F58: the switch that hides the TEST MODE bar is the Owner's local test server's only.
  it('honours FACTORY_HIDE_TEST_MODE_BANNER on local only, and refuses to start with it anywhere else (test included)', () => {
    expect(parseFactoryEnv({ ...LOCAL, FACTORY_HIDE_TEST_MODE_BANNER: '1' }, undefined).FACTORY_HIDE_TEST_MODE_BANNER).toBe('1')
    expect(parseFactoryEnv(LOCAL, undefined).FACTORY_HIDE_TEST_MODE_BANNER).toBeUndefined()
    expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_HIDE_TEST_MODE_BANNER: 'yes' }, undefined)).toThrow(/FACTORY_HIDE_TEST_MODE_BANNER: must be 1/)
    for (const value of ['1', '0']) {
      expect(() => parseFactoryEnv({ ...LOCAL, FACTORY_ENV: 'test', FACTORY_HIDE_TEST_MODE_BANNER: value }, undefined)).toThrow(/FACTORY_HIDE_TEST_MODE_BANNER is for the local test server only/)
      for (const name of ['production', 'staging']) {
        expect(() => parseFactoryEnv({ ...RAILWAY, FACTORY_ENV: name, FACTORY_HIDE_TEST_MODE_BANNER: value }, 'production')).toThrow(/the TEST MODE bar always shows/)
      }
    }
    // From the file too (the boot reads it there).
    const file = variablesFile(`FACTORY_ENV=test\nFACTORY_DATABASE_URL=${LOCAL.FACTORY_DATABASE_URL}\nFACTORY_REDIS_URL=${LOCAL.FACTORY_REDIS_URL}\nFACTORY_QUEUE_PREFIX=w9_01\nFACTORY_HIDE_TEST_MODE_BANNER=1`)
    expect(() => loadFactoryEnv({ file, processEnv: {} })).toThrow(/FACTORY_HIDE_TEST_MODE_BANNER is for the local test server only/)
  })

  it('does not let the file pretend to be Railway', () => {
    const file = variablesFile(
      `FACTORY_ENV=production\nFACTORY_DATABASE_URL=${REMOTE_DATABASE}\nFACTORY_REDIS_URL=${REMOTE_REDIS}\nRAILWAY_ENVIRONMENT=production`,
    )
    expect(() => loadFactoryEnv({ file, processEnv: {} })).toThrow(/runs only on Railway/)
  })
})

describe('own-server (GOLIVE step 1: a real server off Railway)', () => {
  const without = (key: keyof typeof OWN_SERVER) => Object.fromEntries(Object.entries(OWN_SERVER).filter(([name]) => name !== key))

  it('starts with remote hosts, the live defaults and its own folder and key', () => {
    const env = parseFactoryEnv(OWN_SERVER, undefined)
    expect(env.FACTORY_HOST).toBe('::')
    expect(env.FACTORY_QUEUE_PREFIX).toBe('factory')
    expect(env.FACTORY_TRUSTED_PROXIES).toBe('private')
    expect(env.FACTORY_LOCAL_FILES_DIR).toBe('/srv/factory/files')
    expect(env.FACTORY_SECRETS_MASTER_KEY).toBe(TEST_MASTER_KEY)
  })

  it('refuses Railway (staging or production run there)', () => {
    expect(() => parseFactoryEnv(OWN_SERVER, 'production')).toThrow(/own-server is for a machine of your own, not Railway/)
  })

  it('needs everything a live server needs: an https origin, real secrets, the proxies named', () => {
    expect(() => parseFactoryEnv({ ...OWN_SERVER, FACTORY_WEB_ORIGIN: 'http://factory.example.com' }, undefined)).toThrow(/FACTORY_WEB_ORIGIN must be set to the https origin/)
    expect(() => parseFactoryEnv(without('FACTORY_WEB_ORIGIN'), undefined)).toThrow(/FACTORY_WEB_ORIGIN must be set to the https origin/)
    for (const secret of [undefined, LOCAL_COOKIE_SECRET, 'too-short-a-secret']) {
      const variables = secret === undefined ? without('FACTORY_COOKIE_SECRET') : { ...OWN_SERVER, FACTORY_COOKIE_SECRET: secret }
      expect(() => parseFactoryEnv(variables, undefined), String(secret)).toThrow(/FACTORY_COOKIE_SECRET must be a random secret/)
    }
    for (const pepper of [undefined, LOCAL_PIN_PEPPER, 'a-pepper-too-short-for-it']) {
      const variables = pepper === undefined ? without('FACTORY_PIN_PEPPER') : { ...OWN_SERVER, FACTORY_PIN_PEPPER: pepper }
      expect(() => parseFactoryEnv(variables, undefined), String(pepper)).toThrow(/FACTORY_PIN_PEPPER must be a random secret/)
    }
    expect(() => parseFactoryEnv({ ...OWN_SERVER, FACTORY_PIN_PEPPER_PREVIOUS: LOCAL_PIN_PEPPER }, undefined)).toThrow(/FACTORY_PIN_PEPPER_PREVIOUS must be a random secret/)
    expect(() => parseFactoryEnv(without('FACTORY_TRUSTED_PROXIES'), undefined)).toThrow(/FACTORY_TRUSTED_PROXIES must be set with FACTORY_ENV=own-server/)
  })

  it('needs the master key and a files folder outside the temporary folders', () => {
    expect(() => parseFactoryEnv(without('FACTORY_SECRETS_MASTER_KEY'), undefined)).toThrow(/FACTORY_SECRETS_MASTER_KEY must be set with FACTORY_ENV=own-server/)
    expect(() => parseFactoryEnv(without('FACTORY_LOCAL_FILES_DIR'), undefined)).toThrow(/FACTORY_LOCAL_FILES_DIR must be set with FACTORY_ENV=own-server/)
    for (const folder of [join(tmpdir(), 'factory-files'), '/tmp/factory-files', join(realpathSync('/tmp'), 'factory-files'), '/var/tmp/x', '/tmp']) {
      expect(() => parseFactoryEnv({ ...OWN_SERVER, FACTORY_LOCAL_FILES_DIR: folder }, undefined), folder).toThrow(/must not be inside a temporary folder/)
    }
    expect(parseFactoryEnv({ ...OWN_SERVER, FACTORY_LOCAL_FILES_DIR: '/tmpfiles/factory' }, undefined).FACTORY_LOCAL_FILES_DIR).toBe('/tmpfiles/factory')
  })

  it('refuses KMS and AWS variables and the switch that hides the TEST MODE bar', () => {
    for (const key of ['FACTORY_KMS_KEY_ID', 'FACTORY_AWS_ACCESS_KEY_ID', 'FACTORY_AWS_SECRET_ACCESS_KEY'] as const) {
      expect(() => parseFactoryEnv({ ...OWN_SERVER, [key]: RAILWAY[key] }, undefined), key).toThrow(new RegExp(`${key} is refused with FACTORY_ENV=own-server`))
    }
    expect(() => parseFactoryEnv({ ...OWN_SERVER, FACTORY_HIDE_TEST_MODE_BANNER: '1' }, undefined)).toThrow(/the TEST MODE bar always shows/)
  })

  it('reads from the file like every other environment', () => {
    const file = variablesFile(Object.entries(OWN_SERVER).map(([key, value]) => `${key}=${value}`).join('\n'))
    expect(loadFactoryEnv({ file, processEnv: {} }).FACTORY_ENV).toBe('own-server')
  })
})

describe('accepted', () => {
  it('local, on loopback, with defaults', () => {
    expect(parseFactoryEnv(LOCAL, undefined)).toEqual({
      ...LOCAL,
      FACTORY_HOST: '127.0.0.1',
      FACTORY_PORT: 8190,
      FACTORY_WEB_ORIGIN: 'http://localhost:3200',
      FACTORY_COOKIE_SECRET: LOCAL_COOKIE_SECRET,
      FACTORY_PIN_PEPPER: LOCAL_PIN_PEPPER,
      FACTORY_TRUSTED_PROXIES: 'loopback',
      FACTORY_AWS_REGION: 'eu-south-1',
    })
  })

  it('production on Railway, with remote hosts', () => {
    const env = loadFactoryEnv({
      file: join(tmpdir(), 'factory-env-missing', 'variables'),
      processEnv: { ...RAILWAY, FACTORY_PORT: '8080', RAILWAY_ENVIRONMENT: 'production' },
    })
    expect(env.FACTORY_HOST).toBe('::')
    expect(env.FACTORY_PORT).toBe(8080)
    expect(env.FACTORY_TRUSTED_PROXIES).toBe('private')
    expect(env.FACTORY_WEB_ORIGIN).toBe('https://factory.example.com')
    expect(env.FACTORY_QUEUE_PREFIX).toBe('factory')
    expect(Object.isFrozen(env)).toBe(true)
  })
})
