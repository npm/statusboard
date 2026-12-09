import * as EL from './html.js'

const states = {
  'not-applicable': { text: 'N/A', type: 'info', sort: -1 },
  current: { text: 'Enabled', type: 'success', sort: 0 },
  unknown: { text: 'Unknown', type: 'warning', sort: 1 },
  'not-configured': { text: 'Not configured', type: 'secondary', sort: 2 },
  stale: { text: 'Stale', type: 'warning', sort: 3 },
  failing: { text: 'Failing', type: 'danger', sort: 4 },
}

const escapeTitle = value => value.replace(/[&"<>]/g, char => ({
  '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;',
})[char])

const COLLECTION_MAX_AGE = 48 * 60 * 60 * 1000

export default (health, now = Date.now()) => {
  const collected = Date.parse(health?.checkedAt)
  const expired = now - collected > COLLECTION_MAX_AGE
  const usable = Number.isFinite(collected) && !expired
  const { text, type, sort } = (usable && states[health.status]) || states.unknown
  const title = [
    Number.isFinite(collected) && `Collected ${health.checkedAt}`,
    expired && 'Health data is out of date',
    ...(health?.checks ?? []).map(({ branch, directory, status, run }) =>
      `${branch}:${directory} ${status}${run ? ` (${run.conclusion}, ${run.date})` : ''}`),
  ].filter(Boolean).join('\n')
  const badges = [
    EL.cell({ text, type, title: escapeTitle(title), href: health?.url }),
  ]
  const filters = [`Dependabot ${text}`]
  if (health?.backlog === null) {
    badges.push(EL.cell({ text: 'PRs unknown', type: 'warning' }))
    filters.push('PRs unknown')
  } else if (usable && health.backlog) {
    const { count, oldest } = health.backlog
    const backlog = `${count} ${count === 1 ? 'PR' : 'PRs'}${oldest ? ` / ${oldest.age}d` : ''}`
    const warning = oldest?.age >= 90 ? 'danger' : oldest?.age >= 21 ? 'warning' : 'secondary'
    badges.push(EL.cell({
      text: backlog,
      type: warning,
      href: oldest?.url,
      title: oldest ? 'Open Dependabot PRs / age of oldest open PR' : 'No open Dependabot PRs',
    }))
    filters.push(`${backlog}${oldest?.age >= 21 ? ' aging backlog' : ''}`)
  }
  return {
    sort,
    filter: filters.join(' '),
    display: `<span class="dependabot-health">${badges.join('')}</span>`,
  }
}
