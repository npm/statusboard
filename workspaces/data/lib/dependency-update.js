const dependencyTitle = /^(?:deps(?:\([^)]*\))?!?:|(?:chore|build|fix)\(deps(?:-dev)?\)!?:|deps updates?\b)/i

export default (pr) =>
  pr.user?.login === 'dependabot[bot]' ||
  pr.labels.some(label => /^(?:dependencies|deps)$/i.test(label.name)) ||
  dependencyTitle.test(pr.title)
