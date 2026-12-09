const t = require('node:test')
const a = require('node:assert/strict')

t('Dependabot health shows aged PRs without changing check status', async () => {
  const { default: render } = await import('../lib/js/dependabot.mjs')
  const result = render({
    status: 'current',
    checkedAt: '2026-12-08T12:00:00Z',
    backlog: { count: 1, oldest: { age: 23, url: 'https://github.com/npm/example/pull/1' } },
  }, Date.parse('2026-12-08T14:00:00Z'))
  a.match(result.display, /<span class="dependabot-health">/)
  a.match(result.display, /text-bg-success[^>]+>Enabled/)
  a.match(result.display, /text-bg-warning[^>]+>1 PR \/ 23d/)
  a.match(result.display, /Enabled<\/div><a/)
  a.match(result.filter, /aging backlog/)
})

t('the Dependabot cell does not present an expired or absent snapshot as current', async () => {
  const { default: render } = await import('../lib/js/dependabot.mjs')
  const expired = render({
    status: 'current',
    checkedAt: '2026-12-04T12:00:00Z',
    backlog: { count: 0 },
  }, Date.parse('2026-12-08T14:00:00Z'))
  a.match(expired.display, /Health data is out of date/)
  a.match(expired.filter, /Unknown/)
  a.doesNotMatch(expired.display, /Current|0 PRs/)
  a.match(render(null).filter, /Unknown/)
})
