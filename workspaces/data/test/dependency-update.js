import t from 'node:test'
import a from 'node:assert/strict'
import isDependencyUpdate from '../lib/dependency-update.js'
import filterCollection from '../lib/filter-collection.js'
import config from '../lib/config.js'

const pr = (title, { author = 'contributor', labels = [] } = {}) => ({
  title,
  user: { login: author },
  labels: labels.map(name => ({ name })),
})

t('recognizes dependency updates from bots, labels, and title conventions', () => {
  for (const update of [
    pr('chore: bump template-oss', { author: 'dependabot[bot]' }),
    pr('Update libraries', { labels: ['Dependencies'] }),
    pr('Refresh package lock', { labels: ['deps'] }),
    pr('deps: cross-spawn@7.1.2'),
    pr('deps(arborist)!: update dependencies'),
    pr('chore(deps): bump tooling'),
    pr('chore(deps-dev): update eslint'),
    pr('build(deps): update build dependencies'),
    pr('fix(deps): update vulnerable package'),
    pr('Deps updates v10'),
  ]) {
    a.equal(isDependencyUpdate(update), true, update.title)
  }
})

t('does not hide code changes that merely mention dependencies', () => {
  for (const change of [
    pr('fix(arborist): prune shadowed hoisted deps'),
    pr('fix: handle dependencies correctly'),
    pr('test: cover unresolved optional deps'),
    pr('feat: add dependency health'),
    pr('chore: release 1.2.3', { author: 'github-actions[bot]' }),
  ]) {
    a.equal(isDependencyUpdate(change), false, change.title)
  }
})

t('counts non-dependency PRs separately and leaves missing historical values unknown', () => {
  const collect = items => filterCollection({
    items,
    url: new URL('https://github.com/npm/example/pulls?q=is:open'),
    filters: config.prFilter,
    history: [{ count: 4 }, { count: 3, nonDependency: { count: 2 } }],
  })

  const data = collect([
    pr('deps: update a package'),
    pr('Update libraries', { labels: ['Dependencies'] }),
    pr('chore: bump tooling', { author: 'dependabot[bot]' }),
    pr('fix: handle dependency resolution'),
  ])
  a.equal(data.count, 4)
  a.equal(data.nonDependency.count, 1)
  a.deepEqual(data.nonDependency.history, [null, 2, 1])
  const query = new URL(data.nonDependency.url).searchParams.get('q')
  a.match(query, /is:open is:pr/)
  a.match(query, /-author:app\/dependabot -label:Dependencies -label:deps/)
  a.equal(collect([pr('deps: update a package')]).nonDependency.count, 0)
  a.equal(collect([]).nonDependency.count, 0)
})
