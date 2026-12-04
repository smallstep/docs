/**
 * Workflow commands that annotate each violation, errors first. GitHub shows
 * at most 10 of each kind per step, so the order decides which ones appear.
 *
 * @param {import('./rules.mjs').Violation[]} violations
 * @returns {string[]}
 */
export function annotations(violations) {
  return ordered(violations).map(({ severity, file, line, rule, message }) => {
    const properties = [`file=${escapeProperty(file)}`]
    if (line) properties.push(`line=${line}`)
    properties.push(`title=${escapeProperty(rule)}`)
    return `::${severity} ${properties.join(',')}::${escapeData(message)}`
  })
}

/**
 * Markdown for $GITHUB_STEP_SUMMARY. Unlike the annotations, it lists every
 * violation.
 *
 * @param {import('./rules.mjs').Violation[]} violations
 * @returns {string}
 */
export function summary(violations) {
  const lines = ['## Redirect check', '']
  if (violations.length === 0) {
    lines.push('No problems found.')
  } else {
    const groups = grouped(violations)
    lines.push(`${counts(groups)}.`)
    for (const [heading, group] of [
      ['Errors', groups.errors],
      ['New warnings', groups.newWarnings],
      ['Warnings already on the base branch', groups.oldWarnings]
    ]) {
      if (group.length === 0) continue
      lines.push('', `### ${heading}`, '')
      for (const violation of group) {
        lines.push(
          `- **${violation.rule}** \`${location(violation)}\`: ${violation.message}`
        )
      }
    }
  }
  return lines.join('\n') + '\n'
}

/**
 * The counts and one line per violation, for a terminal or the job log.
 *
 * @param {import('./rules.mjs').Violation[]} violations
 * @returns {string}
 */
export function plainText(violations) {
  return [
    `Redirect check: ${counts(grouped(violations))}`,
    ...ordered(violations).map(
      (violation) =>
        `${violation.severity} ${violation.rule} ${location(violation)}: ${violation.message}`
    )
  ].join('\n')
}

function grouped(violations) {
  return {
    errors: violations.filter(({ severity }) => severity === 'error'),
    newWarnings: violations.filter(
      ({ severity, introduced }) => severity === 'warning' && introduced
    ),
    oldWarnings: violations.filter(
      ({ severity, introduced }) => severity === 'warning' && !introduced
    )
  }
}

function ordered(violations) {
  const { errors, newWarnings, oldWarnings } = grouped(violations)
  return [...errors, ...newWarnings, ...oldWarnings]
}

const counts = ({ errors, newWarnings, oldWarnings }) =>
  [
    plural(errors.length, 'error'),
    plural(newWarnings.length, 'new warning'),
    plural(oldWarnings.length, 'existing warning')
  ].join(', ')

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`

const location = ({ file, line }) => (line ? `${file}:${line}` : file)

// The escaping @actions/core applies to workflow command data and properties.
const escapeData = (value) =>
  String(value)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A')

const escapeProperty = (value) =>
  escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C')
