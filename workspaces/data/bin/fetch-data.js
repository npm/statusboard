import path from 'path'
import timers from 'timers/promises'
import pLog from 'proc-log'
import writeJson from '../lib/write-json.js'
import Api from '../lib/api/index.js'
import fetchData from '../lib/project-data.js'
import collectDependabot from '../lib/dependabot.js'
import logger from '../lib/logger.js'
import getProjectsHistory from '../lib/projects-history.js'
import pAll from '../lib/p-all.js'
import wwwPaths from 'www'
import config from '../lib/config.js'
import updateMetadata from '../lib/update-metadata.js'
import { fileURLToPath } from 'url'
import { readFileSync } from 'fs'

logger()
const metadata = updateMetadata(fileURLToPath(import.meta.url))
const api = Api(config)

const getProjects = (query) => {
  const projects = JSON.parse(readFileSync(wwwPaths.maintained, 'utf-8'))

  const projectKeys = projects.reduce((set, p) => {
    for (const k of Object.keys(p)) {
      set.add(k)
    }
    return set
  }, new Set())
  // This reuses the repoQuery config but only looks at query parts that indicate
  // a specific repo. This is because this reads from our `maintained.json` list
  // but sometimes during debugging we want to isolate a specific repo to test its
  // data, eg `npm run -w data fetch:data -- --repoQuery='id:npm_cli'`
  const filter = query.split(' ').map(q => {
    const [key, value] = q.split(':')
    if (projectKeys.has(key)) {
      return (p) => p[key] === value
    }
  }).filter(Boolean)
  return filter.length ? projects.filter(p => filter.some(fn => fn(p))) : projects
}

const writeData = async ({ write, ...restConfig }) => {
  const projects = getProjects(restConfig.repoQuery)

  const dailyFile = wwwPaths.daily(metadata.date)

  const projectsHistory = await getProjectsHistory({
    projects,
    dir: wwwPaths.dailyDir,
    filter: (f) => f !== path.basename(dailyFile),
  })

  const dependabotByRepo = new Map()
  const contents = await pAll(projects.map(project => async () => {
    const data = await fetchData({
      api, project, history: projectsHistory[project.id], ...restConfig,
    })
    const { owner, name, defaultBranch, archived } = data
    const key = `${owner}/${name}`
    if (!dependabotByRepo.has(key)) {
      dependabotByRepo.set(key, await collectDependabot({
        api, owner, name, defaultBranch, archived, now: metadata.date.valueOf(),
      }))
    }
    return { ...data, dependabot: dependabotByRepo.get(key) }
  }))

  if (!write) {
    return { message: JSON.stringify(contents, null, 2) }
  }

  const results = await writeJson([
    { path: dailyFile, indent: 2 },
    { path: wwwPaths.latest, indent: 2 },
  ], contents)

  return {
    message: results.map((f) => f.message).join('\n'),
    dependabotErrors: [...dependabotByRepo.values()]
      .filter(health => health.collectionFailed).length,
  }
}

const main = async (currentRun = 0) => {
  currentRun++

  pLog.log.info('='.repeat(80))
  pLog.log.info('='.repeat(80))
  pLog.log.info(`Starting: run number ${currentRun} at ${new Date().toISOString()}`)
  pLog.log.info('='.repeat(80))
  pLog.log.info('='.repeat(80))

  try {
    return await writeData(config)
  } catch (err) {
    pLog.log.error(err)
    pLog.log.error('status', err.status)

    if (err.status === 403 && currentRun <= 5) {
      const retryDelay = config.delay ? (currentRun + 1) * config.delay * 60 * 10 : 0
      pLog.log.warn('='.repeat(80))
      pLog.log.warn('='.repeat(80))
      pLog.log.warn(`Retrying: run number ${currentRun} fetch-data script in ${retryDelay}ms`)
      pLog.log.warn('='.repeat(80))
      pLog.log.warn('='.repeat(80))
      return timers.setTimeout(retryDelay).then(() => main(currentRun))
    }

    throw err
  }
}

main()
  .then(({ message, dependabotErrors }) => {
    console.log(message)
    if (dependabotErrors && process.env.GITHUB_ACTIONS === 'true') {
      console.log(`::warning::Dependabot health collection incomplete for ${dependabotErrors} repositories`)
    }
    return config.write ? metadata.save({ status: 'success', dependabotErrors }) : undefined
  })
  .catch(async (err) => {
    if (config.write) {
      await metadata.save({ status: 'error' })
    }
    throw err
  })
