import path from 'node:path'
import pLog from 'proc-log'
import { parse } from 'yaml'

const DAY = 24 * 60 * 60 * 1000

const configuredChecks = (config, defaultBranch) => {
  const { version, updates } = parse(config) ?? {}
  if (version !== 2 || !Array.isArray(updates)) {
    throw new Error('Invalid Dependabot configuration: expected version 2 and an updates list')
  }

  return updates.flatMap(update => {
    if (typeof update?.['package-ecosystem'] !== 'string') {
      throw new Error('Invalid Dependabot configuration: missing package ecosystem')
    }
    if (update['package-ecosystem'] !== 'npm') {
      return []
    }
    const limit = update['open-pull-requests-limit']
    const branch = update['target-branch'] ?? defaultBranch
    const interval = update.schedule?.interval
    const directories = update.directories ?? [update.directory]
    if ((limit !== undefined && (!Number.isInteger(limit) || limit < 0)) ||
        typeof branch !== 'string' || !branch || typeof interval !== 'string' ||
        !Array.isArray(directories) || !directories.length ||
        directories.some(dir => typeof dir !== 'string' || !dir.startsWith('/'))) {
      throw new Error('Invalid Dependabot configuration: check the npm target branch, schedule, directories, and PR limit')
    }
    return directories.map(dir => ({
      branch, interval, directory: path.posix.resolve(dir), ...(limit === 0 && { disabled: true }),
    }))
  })
}

const deadline = (date, interval) => {
  if (interval === 'weekly') {
    return date + 8 * DAY
  }
  if (interval === 'daily') {
    let weekdays = 0
    while (weekdays < 2) {
      date += DAY
      const day = new Date(date).getUTCDay()
      weekdays += Number(day !== 0 && day !== 6)
    }
    return date
  }
  return NaN
}

const evaluateCheck = (check, runs, now) => {
  const { directory, interval } = check
  // A full update check names only the directory; security and grouped jobs can name dependencies.
  const run = runs.find(item => {
    const [, dir] = item.name?.match(/^npm_and_yarn in (.+?) - Update #\d+$/) ?? []
    return dir?.startsWith('/') && !dir.includes(' for ') &&
      path.posix.resolve(dir) === directory && item.status === 'completed'
  })
  if (!run) {
    return { ...check, status: 'unknown' }
  }

  const date = Date.parse(run.created_at)
  const expires = deadline(date, interval)
  const status = !run.conclusion || !Number.isFinite(date) ? 'unknown'
    : run.conclusion !== 'success' ? 'failing'
    : !Number.isFinite(expires) ? 'unknown'
    : now > expires ? 'stale' : 'current'
  return {
    ...check,
    status,
    run: { date: run.created_at, conclusion: run.conclusion, url: run.html_url },
  }
}

const collectChecks = async ({ api, owner, name, defaultBranch, now }) => {
  const config = await api.getDependabotConfig(owner, name)
  if (config === null) {
    const shellInstaller = owner === 'npm' && name === 'npm-install-script' &&
      await api.getPkg(owner, name) === null
    return { status: shellInstaller ? 'not-applicable' : 'not-configured' }
  }
  const configured = configuredChecks(config, defaultBranch)
  if (!configured.some(check => !check.disabled)) {
    return { status: 'not-configured' }
  }

  const workflow = await api.getDependabotWorkflow(owner, name)
  if (!workflow) {
    return { status: 'unknown' }
  }
  if (workflow.state !== 'active') {
    return { status: 'failing' }
  }

  let collectionFailed = false
  const branchRuns = new Map()
  const checks = []
  for (const check of configured) {
    if (check.disabled) {
      checks.push({ ...check, status: 'not-configured' })
      continue
    }
    const { branch } = check
    if (!branchRuns.has(branch)) {
      try {
        branchRuns.set(branch, await api.getDependabotRuns(owner, name, workflow.id, branch))
      } catch (error) {
        pLog.log.warn('dependabot', `${owner}/${name} (${branch}): ${error.message}`)
        collectionFailed = true
        branchRuns.set(branch, [])
      }
    }
    checks.push(evaluateCheck(check, branchRuns.get(branch), now))
  }

  const attention = ['failing', 'stale', 'not-configured', 'unknown', 'current']
    .map(status => checks.find(check => check.status === status)).find(Boolean)
  return {
    status: attention.status,
    url: attention.run?.url,
    checks,
    collectionFailed,
  }
}

const collectBacklog = async ({ api, owner, name, now }) => {
  const pulls = await api.getDependabotPulls(owner, name)
  let oldest
  for (const pull of pulls) {
    const date = Date.parse(pull.created_at)
    if (!Number.isFinite(date)) {
      throw new Error('Missing Dependabot pull request creation date')
    }
    if (!oldest || date < oldest.date) {
      oldest = { date, url: pull.html_url }
    }
  }
  return {
    count: pulls.length,
    oldest: oldest ? {
      age: Math.max(0, Math.floor((now - oldest.date) / DAY)),
      url: oldest.url,
    } : null,
  }
}

export default async ({ api, owner, name, defaultBranch, archived, now }) => {
  const checkedAt = new Date(now).toISOString()
  if (archived) {
    return { checkedAt, status: 'not-applicable' }
  }
  const context = { api, owner, name, defaultBranch, now }
  let health
  try {
    health = await collectChecks(context)
  } catch (error) {
    pLog.log.warn('dependabot', `${owner}/${name}: ${error.message}`)
    health = { status: 'unknown', collectionFailed: true }
  }
  if (health.status !== 'not-applicable') {
    try {
      health.backlog = await collectBacklog(context)
    } catch (error) {
      pLog.log.warn('dependabot', `${owner}/${name} backlog: ${error.message}`)
      health.backlog = null
      health.collectionFailed = true
    }
  }
  return { checkedAt, ...health }
}
