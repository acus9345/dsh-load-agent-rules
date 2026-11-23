/**
 * Minimal YAML front matter parser for rule files.
 *
 * Supports the subset rule files use: `key: value` scalars (quoted or bare),
 * booleans, inline lists (`[a, b]`), and block lists (`- a`). Anything else
 * is kept as a raw string.
 */

/** Parsed front matter values. */
export type FrontValue = string | boolean | string[]

/** A rule file split into front matter and body. */
export interface ParsedRuleFile {
  data: Record<string, FrontValue>
  body: string
}

/** Find the closing quote for a quoted token starting at `open`, or `-1` if not a closed quoted token. */
const findClosingQuote = (raw: string, open: number): number => {
  const quote = raw[open]!
  for (let j = open + 1; j < raw.length; j += 1) {
    const ch = raw[j]!
    if (quote === '"' && ch === '\\' && j + 1 < raw.length) {
      j += 1
      continue
    }
    if (ch !== quote) continue
    if (quote === "'" && raw[j + 1] === "'") {
      j += 1
      continue
    }
    let next = j + 1
    while (next < raw.length && (raw[next] === ' ' || raw[next] === '\t')) next += 1
    if (next === raw.length || raw[next] === ',') return j
  }
  return -1
}

const unquote = (v: string): string => {
  const t = v.trim()
  if (t.length >= 2 && (t.startsWith('"') || t.startsWith("'")) && findClosingQuote(t, 0) === t.length - 1) {
    return t.slice(1, -1)
  }
  return t
}

/** Find the closing `]` for a glob character class starting at `open`, or `-1` if unmatched before a separator. */
const findClosingBracket = (raw: string, open: number): number => {
  for (let j = open + 1; j < raw.length; j += 1) {
    const ch = raw[j]!
    if (ch === ']') return j
    if (ch === '/' || ch === '[') return -1
  }
  return -1
}

/** Split on commas outside quoted items, `[...]` character classes, and balanced `{...}` brace groups. */
const splitTopLevel = (raw: string): string[] => {
  const splits: number[] = []
  const openBraces: Array<{ commas: number[] }> = []
  let tokenStart = 0
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if ((ch === '"' || ch === "'") && openBraces.length === 0 && raw.slice(tokenStart, i).trim() === '') {
      const close = findClosingQuote(raw, i)
      if (close !== -1) {
        i = close
        continue
      }
    }
    if (ch === '[') {
      const end = findClosingBracket(raw, i)
      if (end !== -1) {
        i = end
        continue
      }
    } else if (ch === '{') {
      openBraces.push({ commas: [] })
    } else if (ch === '}' && openBraces.length > 0) {
      openBraces.pop()
    } else if (ch === ',') {
      if (openBraces.length === 0) {
        splits.push(i)
        tokenStart = i + 1
      } else {
        openBraces[openBraces.length - 1]!.commas.push(i)
      }
    }
  }
  for (const frame of openBraces) splits.push(...frame.commas)
  splits.sort((a, b) => a - b)
  const items: string[] = []
  let start = 0
  for (const idx of splits) {
    items.push(raw.slice(start, idx))
    start = idx + 1
  }
  items.push(raw.slice(start))
  return items
}

const scalar = (raw: string): FrontValue => {
  const v = raw.trim()
  if (v === 'true') return true
  if (v === 'false') return false
  if (v.startsWith('[') && v.endsWith(']')) {
    return splitTopLevel(v.slice(1, -1)).map(unquote).filter(s => s.length > 0)
  }
  return unquote(v)
}

/**
 * Split front matter from a rule file.
 * @param text - full file text.
 * @returns front matter fields and the remaining body.
 */
export function parseFrontmatter(text: string): ParsedRuleFile {
  const source = text.replace(/^\uFEFF/, '')
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)/.exec(source)
  if (m === null) return { data: {}, body: source }
  const data: Record<string, FrontValue> = {}
  let listKey: string | undefined
  for (const line of m[1]!.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || line.trim() === '') continue
    const item = /^\s*-\s+(.*)$/.exec(line)
    if (item !== null && listKey !== undefined) {
      const current = data[listKey]
      const list = Array.isArray(current) ? current : []
      list.push(unquote(item[1]!))
      data[listKey] = list
      continue
    }
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (kv === null) continue
    const key = kv[1]!
    const value = kv[2]!
    if (value.trim() === '') {
      listKey = key
      data[key] = []
    } else {
      listKey = undefined
      data[key] = scalar(value)
    }
  }
  return { data, body: source.slice(m[0].length) }
}

/**
 * Normalise a globs field: a list, or a comma-separated string.
 * @param value - raw front matter value.
 * @returns glob list (empty when absent).
 */
export function globList(value: FrontValue | undefined): string[] {
  if (value === undefined || typeof value === 'boolean') return []
  const items = Array.isArray(value) ? value : splitTopLevel(value)
  return items.map(unquote).filter(s => s.length > 0)
}
