import { default as t } from 'node:test'
import { default as a } from 'node:assert/strict'
import { inactiveWorkflows } from '../lib/project-data.js'

t.test('only workflows GitHub disabled for inactivity are reported', () => {
  const workflows = [
    { name: 'CI', path: '.github/workflows/ci.yml', state: 'disabled_inactivity' },
    { name: 'Audit', path: '.github/workflows/audit.yml', state: 'active' },
    { name: 'CodeQL', path: '.github/workflows/codeql-analysis.yml', state: 'disabled_manually' },
    { name: 'Dependabot', path: 'dynamic/dependabot/dependabot-updates', state: 'disabled_inactivity' },
  ]
  a.deepEqual(inactiveWorkflows(workflows, 'https://github.com/npm/fs'), [
    { name: 'CI', url: 'https://github.com/npm/fs/actions/workflows/ci.yml' },
  ])
  a.equal(inactiveWorkflows(null, 'https://github.com/npm/fs'), undefined)
})
