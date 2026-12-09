import * as EL from './html.js'

const conclusions = {
  success: { icon: 'check-circle', type: 'success', sort: 0 },
  neutral: { icon: 'pause-circle', type: 'info', sort: 1 },
  failure: { icon: 'x-circle', type: 'danger', sort: 2 },
}

export default (conclusion, status) => {
  const disabled = status?.disabledWorkflows ?? []
  if (disabled.length) {
    const names = disabled.map(w => w.name).join(', ')
    return {
      sort: 3,
      filter: `CI disabled ${names}`,
      display: EL.cell({
        text: `${EL.icon('slash-circle')} Disabled`,
        type: 'warning',
        href: disabled[0].url,
        title: `Disabled after 60 days without activity: ${names}`,
      }),
    }
  }
  const match = conclusions[conclusion]
  if (!match) {
    return {
      sort: 4,
      filter: 'None',
      display: EL.cell({ text: 'None', type: 'warning', href: status?.url }),
    }
  }
  return {
    sort: match.sort,
    filter: conclusion,
    display: EL.cell({ text: EL.icon(match.icon), type: match.type, href: status?.url }),
  }
}
