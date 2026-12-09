import { Octokit } from '@octokit/rest'
import { retry } from '@octokit/plugin-retry'
import { throttling } from '@octokit/plugin-throttling'
import pLog from 'proc-log'
import lodash from 'lodash'
import config from '../config.js'

const { groupBy, orderBy } = lodash

export default ({ auth }) => {
  const REST = new (Octokit.plugin(retry, throttling))({
    auth,
    log: pLog,
    retry: {
      doNotRetry: [404, 422],
    },
    request: {
      retries: 1,
      retryAfter: 5,
    },
    throttle: {
      onRateLimit: (retryAfter, options, octokit) => {
        octokit.log.warn(
          `Request quota exhausted for request ${options.method} ${options.url}`
        )

        if (options.request.retryCount < 5) {
          octokit.log.info(`Retrying after ${retryAfter} seconds!`)
          return true
        }
      },
      onSecondaryRateLimit: (retryAfter, options, octokit) => {
        octokit.log.warn(
          `SecondaryRateLimit detected for request ${options.method} ${options.url}`
        )

        if (options.request.retryCount < 5) {
          octokit.log.info(`Retrying after ${retryAfter} seconds!`)
          return true
        }
      },
    },
  })

  const getRepo = (owner, repo) => {
    pLog.log.verbose(`rest:repo:get`, `${owner}/${repo}`)
    return REST.repos.get({ owner, repo }).then(d => d.data)
  }

  const getDependencyLock = async (repository, commit) => {
    const [owner, repo] = repository.split('/')
    const response = await REST.repos.getContent({
      owner,
      repo,
      path: 'package-lock.json',
      ref: commit,
      mediaType: { format: 'raw' },
    })
    return typeof response.data === 'string' ? JSON.parse(response.data) : response.data
  }

  const getCommit = async (owner, name, p) => {
    pLog.log.verbose(`rest:repo:commit`, `${owner}/${name}${p ? `/${p}` : ''}`)

    return REST.repos.listCommits({
      owner,
      repo: name,
      path: p,
      per_page: 1,
    }).then((r) => r.data[0])
  }

  const getStatus = async (owner, name, ref) => {
    pLog.log.verbose(`rest:repo:status`, `${owner}/${name}#${ref}`)

    const allCheckRuns = await REST.paginate(REST.checks.listForRef, {
      owner,
      repo: name,
      ref,
      // since we are paginating through all checks for the ref, you might
      // think we should make per_page=100 since that is the max, but that
      // makes it very flaky and prone to 500 for npm/cli. its safer (but slower)
      // to make more but smaller requests
      per_page: 30,
    })

    // For some of our repos that don't get very many commits, we still run
    // a lot of scheduled actions against them. This reduces a status to the
    // latest check for each run name (eg, 'test (12.13.0, windows-latest, cmd)')
    const runsByName = groupBy(allCheckRuns, 'name')

    const checkRuns = Object.entries(runsByName).reduce((acc, [checkName, runs]) => {
      if (config.checkRunFilter(checkName, runs)) {
        const [latestRun] = orderBy(runs, 'completed_at', 'desc')
        acc.push(latestRun)
      }
      return acc
    }, [])

    pLog.log.verbose(`rest:repo:status:names`, checkRuns.map(c => c.name).join('\n'))

    const failures = ['action_required', 'cancelled', 'failure', 'stale', 'timed_out', null]
    const statuses = { neutral: false, success: false, skipped: false }

    for (const checkRun of checkRuns) {
      // return early for any failures
      if (failures.includes(checkRun.conclusion)) {
        return { url: checkRun.html_url, conclusion: 'failure' }
      }
      statuses[checkRun.conclusion] = true
    }

    // Skipped or neutral and no successes is neutral
    if ((statuses.neutral || statuses.skipped) && !statuses.success) {
      return { conclusion: 'neutral' }
    }

    // otherwise allow some neutral/skipped as long as there
    // are other successful runs
    return { conclusion: 'success' }
  }

  const getAllIssuesAndPullRequests = (owner, name, query = '') => {
    pLog.log.verbose('rest:issues:getAll', `${owner}/${name}`)

    return REST.paginate(REST.search.issuesAndPullRequests, {
      q: `repo:${owner}/${name}+${query}`,
    })
  }

  // workspace rows and Dependabot health read the same repo workflows
  const workflowsByRepo = new Map()
  const getWorkflows = (owner, repo) => {
    const key = `${owner}/${repo}`
    if (!workflowsByRepo.has(key)) {
      const request = REST.paginate(REST.actions.listRepoWorkflows, {
        owner, repo, per_page: 100,
      })
      request.catch(() => workflowsByRepo.delete(key))
      workflowsByRepo.set(key, request)
    }
    return workflowsByRepo.get(key)
  }

  const getDependabotWorkflow = async (owner, repo) => {
    const workflows = await getWorkflows(owner, repo)
    return workflows.find(workflow => workflow.path === 'dynamic/dependabot/dependabot-updates')
  }

  const getDependabotRuns = async (owner, repo, workflowId, branch) => {
    const { data } = await REST.actions.listWorkflowRuns({
      owner, repo, workflow_id: workflowId, branch, per_page: 100,
    })
    return data.workflow_runs
  }

  const getDependabotPulls = (owner, repo) => REST.paginate(REST.pulls.list, {
    owner, repo, state: 'open', per_page: 100,
  }, ({ data }) => data.filter(pull => pull.user?.login === 'dependabot[bot]'))

  return {
    getDependencyLock,
    getRepo,
    getCommit,
    getStatus,
    getAllIssuesAndPullRequests,
    getWorkflows,
    getDependabotWorkflow,
    getDependabotRuns,
    getDependabotPulls,
  }
}
