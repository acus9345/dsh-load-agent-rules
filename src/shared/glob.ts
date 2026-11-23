/**
 * Small glob matcher (`**`, `*`, `?`, `[...]`, `{a,b}`) for workspace-relative
 * POSIX paths. A pattern without a slash matches the basename at any depth,
 * like `.gitignore`.
 */

const cache = new Map<string, RegExp>()

/**
 * Compile one glob to a regular expression.
 * @param glob - the pattern.
 * @returns an anchored expression over a POSIX relative path.
 */
export function globToRegExp(glob: string): RegExp {
  const cached = cache.get(glob)
  if (cached !== undefined) return cached
  let pattern = glob.trim().replace(/^\.\//, '')
  if (pattern.startsWith('/')) pattern = pattern.slice(1)
  else if (!pattern.includes('/')) pattern = `**/${pattern}`
  if (pattern.endsWith('/')) pattern += '**'
  const parts: string[] = []
  const openBraces: Array<{ open: number; commas: number[] }> = []
  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]!
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        const slashAfter = pattern[i + 2] === '/'
        parts.push(slashAfter ? '(?:.*/)?' : '.*')
        i += slashAfter ? 3 : 2
        continue
      }
      parts.push('[^/]*')
    } else if (ch === '?') {
      parts.push('[^/]')
    } else if (ch === '[') {
      const end = pattern.indexOf(']', i + 1)
      if (end === -1) {
        parts.push('\\[')
      } else {
        const cls = `[${pattern.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`
        try {
          new RegExp(cls)
          parts.push(cls)
          i = end
        } catch {
          parts.push('\\[')
        }
      }
    } else if (ch === '{') {
      openBraces.push({ open: parts.length, commas: [] })
      parts.push('(?:')
    } else if (ch === '}' && openBraces.length > 0) {
      openBraces.pop()
      parts.push(')')
    } else if (ch === ',' && openBraces.length > 0) {
      openBraces[openBraces.length - 1]!.commas.push(parts.length)
      parts.push('|')
    } else {
      parts.push(ch.replace(/[.+^${}()|\\]/g, '\\$&'))
    }
    i += 1
  }
  for (const frame of openBraces) {
    parts[frame.open] = '\\{'
    for (const ci of frame.commas) parts[ci] = ','
  }
  const compiled = new RegExp(`^${parts.join('')}$`)
  cache.set(glob, compiled)
  return compiled
}

/**
 * Test a relative path against any of the globs.
 * @param path - workspace-relative path with `/` separators.
 * @param globs - patterns; a leading `!` negates (later entries win).
 * @returns whether the path is selected.
 */
export function matchesAny(path: string, globs: readonly string[]): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '')
  let matched = false
  for (const glob of globs) {
    const trimmed = glob.trim()
    if (trimmed === '') continue
    if (trimmed.startsWith('!')) {
      if (globToRegExp(trimmed.slice(1)).test(normalized)) matched = false
    } else if (globToRegExp(trimmed).test(normalized)) {
      matched = true
    }
  }
  return matched
}
