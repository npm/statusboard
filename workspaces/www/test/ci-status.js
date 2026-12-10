const t = require('node:test')
const a = require('node:assert/strict')

t('disabled CI replaces the last check result', async () => {
  const { default: render } = await import('../lib/js/ci-status.mjs')
  const result = render('success', {
    url: 'https://github.com/npm/fs/actions',
    disabledWorkflows: [
      { name: 'CI', url: 'https://github.com/npm/fs/actions/workflows/ci.yml' },
      { name: 'Audit', url: 'https://github.com/npm/fs/actions/workflows/audit.yml' },
    ],
  })
  a.match(result.display, /text-bg-warning/)
  a.match(result.display, /href="https:\/\/github.com\/npm\/fs\/actions\/workflows\/ci.yml"/)
  a.match(result.display, /title="Disabled after 60 days without activity: CI, Audit"/)
  a.match(result.filter, /CI disabled/)
  a.ok(result.sort > render('failure', {}).sort)
})

t('active CI keeps the check result', async () => {
  const { default: render } = await import('../lib/js/ci-status.mjs')
  const result = render('success', { url: 'https://github.com/npm/fs/actions', disabledWorkflows: [] })
  a.match(result.display, /text-bg-success/)
  a.doesNotMatch(result.display, /Disabled/)
  a.match(render(undefined, null).display, /None/)
})
