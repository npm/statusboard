import t from 'node:test'
import a from 'node:assert/strict'
import collect from '../lib/dependabot.js'

const config = (interval, extra = '') => `version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule: { interval: ${interval} }
${extra}`

const release = `  - package-ecosystem: npm
    directories: [/one, /two]
    target-branch: release/v1
    schedule: { interval: daily }
`

const run = (date, conclusion = 'success', directory = '/.') => ({
  name: `npm_and_yarn in ${directory} - Update #123`,
  status: 'completed',
  conclusion,
  created_at: date,
  html_url: 'https://github.com/npm/example/actions/runs/123',
})

const collectWith = (methods, {
  now = '2026-12-08T14:00:00Z', name = 'example', archived = false,
} = {}) => collect({
  api: {
    getDependabotConfig: async () => config('daily'),
    getDependabotWorkflow: async () => ({ id: 1, state: 'active' }),
    getDependabotRuns: async () => [],
    getDependabotPulls: async () => [],
    getPkg: async () => null,
    ...methods,
  },
  owner: 'npm',
  name,
  defaultBranch: 'main',
  archived,
  now: Date.parse(now),
})

t('freshness allows for weekends and follows the configured interval', async () => {
  const friday = '2026-12-04T12:00:00Z'
  const daily = { getDependabotRuns: async () => [run(friday)] }
  a.equal((await collectWith(daily, { now: '2026-12-07T14:00:00Z' })).status, 'current')
  a.equal((await collectWith(daily)).status, 'stale')
  const weekly = { ...daily, getDependabotConfig: async () => config('weekly') }
  a.equal((await collectWith(weekly)).status, 'current')
  a.equal((await collectWith(weekly, { now: '2026-12-12T14:00:00Z' })).status, 'stale')
})

t('a fresh targeted update cannot mask a stale full version check', async () => {
  const health = await collectWith({
    getDependabotRuns: async () => [
      run('2026-12-08T12:00:00Z', 'success', '/. for semver'),
      run('2026-11-20T12:00:00Z'),
    ],
  })
  a.equal(health.status, 'stale')
  a.equal(health.checks[0].run.date, '2026-11-20T12:00:00Z')
})

t('checks each configured branch and directory, fetching runs once per branch', async () => {
  const branches = []
  const health = await collectWith({
    getDependabotConfig: async () => config('daily', release),
    getDependabotRuns: async (owner, name, id, branch) => {
      branches.push(branch)
      if (branch === 'main') {
        return [run('2026-12-08T12:00:00Z')]
      }
      return [
        run('2026-12-08T12:00:00Z', 'success', '/two/'),
        run('2026-12-08T12:00:00Z', 'failure', '/one'),
      ]
    },
  })
  a.deepEqual(branches, ['main', 'release/v1'])
  a.deepEqual(health.checks.map(check => check.status), ['current', 'failing', 'current'])
  a.equal(health.status, 'failing')
})

t('missing config, disabled version updates, and non-applicable repos stay distinct', async () => {
  const missing = { getDependabotConfig: async () => null }
  a.equal((await collectWith(missing)).status, 'not-configured')
  a.equal((await collectWith(missing, { name: 'npm-install-script' })).status, 'not-applicable')
  const withManifest = await collectWith({
    ...missing, getPkg: async () => ({ name: 'npm-install-script' }),
  }, { name: 'npm-install-script' })
  a.equal(withManifest.status, 'not-configured')
  const archived = await collectWith({
    getDependabotConfig: async () => a.fail('archived repos should not check configuration'),
  }, { archived: true })
  a.equal(archived.status, 'not-applicable')
  const mixed = await collectWith({
    getDependabotConfig: async () => config('daily', `    open-pull-requests-limit: 0\n${release}`),
    getDependabotRuns: async () => [
      run('2026-12-08T12:00:00Z', 'success', '/one'),
      run('2026-12-08T12:00:00Z', 'success', '/two'),
    ],
  })
  a.equal(mixed.status, 'not-configured')
})

t('missing run history and permission failures do not read as healthy', async () => {
  a.equal((await collectWith({})).status, 'unknown')
  const health = await collectWith({
    getDependabotRuns: async () => {
      throw new Error('permission denied')
    },
    getDependabotPulls: async () => {
      throw new Error('permission denied')
    },
  })
  a.equal(health.status, 'unknown')
  a.equal(health.backlog, null)
  a.equal(health.collectionFailed, true)
})

t('open PR age is independent of check freshness', async () => {
  const oldest = 'https://github.com/npm/example/pull/1'
  const health = await collectWith({
    getDependabotRuns: async () => [run('2026-12-08T12:00:00Z')],
    getDependabotPulls: async () => [
      { created_at: '2026-12-08T12:00:00Z' },
      { created_at: '2026-10-29T14:00:00Z', html_url: oldest },
    ],
  })
  a.equal(health.status, 'current')
  a.deepEqual(health.backlog, { count: 2, oldest: { age: 40, url: oldest } })
})
