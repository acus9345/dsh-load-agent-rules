/**
 * Minimal YAML front matter parser for rule files.
 *
 * Supports the subset rule files use: `key: value` scalars (quoted or bare),
 * booleans, inline lists (`[a, b]`), block lists (`- a`), and block text
 * (`>` and `|`). Anything else is kept as a raw string.
 */

/** Parsed front matter values. */
export type FrontValue = string | boolean | string[]

/** A rule file split into front matter and body. */
export interface ParsedRuleFile {
  data: Record<string, FrontValue>
  body: string
}

/** One whole quoted string; `"a", "b"` is two. */
const QUOTED = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')$/

const unquote = (v: string): string => {
  const t = v.trim()
  return QUOTED.test(t) ? t.slice(1, -1) : t
}

/** Split at commas that are not inside quotes or `{a,b}` braces. */
function splitList(text: string): string[] {
  const out: string[] = []
  let item = ''
  let quote = ''
  let depth = 0
  for (const ch of text) {
    if (quote !== '') {
      if (ch === quote) quote = ''
    } else if ((ch === '"' || ch === "'") && item.trim() === '') quote = ch
    else if (ch === '{') depth += 1
    else if (ch === '}') depth -= 1
    else if (ch === ',' && depth <= 0) {
      out.push(item)
      item = ''
      continue
    }
    item += ch
  }
  return [...out, item].map(unquote).filter(s => s.length > 0)
}

const scalar = (raw: string): FrontValue => {
  // A comment may follow a boolean, a quoted string or a list; elsewhere ` #` can be part of the text.
  const v = raw.trim().replace(/^(true|false|"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|\[.*\])\s+#.*$/, '$1')
  if (v === 'true') return true
  if (v === 'false') return false
  if (v.startsWith('[') && v.endsWith(']')) {
    return splitList(v.slice(1, -1))
  }
  return unquote(v)
}

/**
 * Split front matter from a rule file.
 * @param text - full file text.
 * @returns front matter fields and the remaining body.
 */
export function parseFrontmatter(text: string): ParsedRuleFile {
  const source = text.replace(/^﻿/, '')
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)/.exec(source)
  if (m === null) return { data: {}, body: source }
  const data: Record<string, FrontValue> = {}
  let listKey: string | undefined
  let textKey: string | undefined
  for (const line of m[1]!.split(/\r?\n/)) {
    if (textKey !== undefined && /^\s/.test(line)) {
      data[textKey] = `${data[textKey] as string} ${line.trim()}`.trim()
      continue
    }
    textKey = undefined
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
    } else if (/^[>|][+-]?\s*$/.test(value)) {
      listKey = undefined
      textKey = key
      data[key] = ''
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
  return Array.isArray(value) ? value.map(s => s.trim()).filter(s => s.length > 0) : splitList(value)
}
