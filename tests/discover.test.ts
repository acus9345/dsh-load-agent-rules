import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverRules, RULE_SOURCES } from '../src/discover.ts'
import { parseFrontmatter, globList } from '../src/frontmatter.ts'
import { apply } from '../src/index.ts'
import { renderAttached, renderBaseline } from '../src/render.ts'
import { matchesAny } from '../src/shared/glob.ts'

const project = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'))
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), content)
  }
  return dir
}
const opts = { sources: RULE_SOURCES, maxFileBytes: 100_000 }

test('front matter: scalars, inline and block lists, comma globs', () => {
  const { data, body } = parseFrontmatter('---\ndescription: "Testing rules"\nglobs: src/**/*.ts, tests/**\nalwaysApply: false\ntags:\n  - a\n  - b\n---\nBody here\n')
  assert.equal(data.description, 'Testing rules')
  assert.deepEqual(globList(data.globs), ['src/**/*.ts', 'tests/**'])
  assert.equal(data.alwaysApply, false)
  assert.deepEqual(data.tags, ['a', 'b'])
  assert.equal(body, 'Body here\n')
  assert.deepEqual(parseFrontmatter('no front matter').data, {})
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: ["*.py", "*.pyi"]\n---\n').data.globs), ['*.py', '*.pyi'])
})

test('cursor rules map to always / glob / requested / manual', () => {
  const root = project({
    '.cursor/rules/style.mdc': '---\nalwaysApply: true\n---\nUse tabs.',
    '.cursor/rules/react.mdc': '---\nglobs: "*.tsx"\n---\nUse function components.',
    '.cursor/rules/db.mdc': '---\ndescription: Database migration conventions\n---\nNever edit old migrations.',
    '.cursor/rules/misc.mdc': 'Manual rule.',
    '.cursorrules': 'Legacy rule.',
  })
  const rules = discoverRules(root, opts)
  const byName = Object.fromEntries(rules.map(r => [r.name, r]))
  assert.equal(byName['.cursor/rules/style.mdc']!.mode, 'always')
  assert.equal(byName['.cursor/rules/react.mdc']!.mode, 'glob')
  assert.deepEqual(byName['.cursor/rules/react.mdc']!.globs, ['*.tsx'])
  assert.equal(byName['.cursor/rules/db.mdc']!.mode, 'requested')
  assert.equal(byName['.cursor/rules/misc.mdc']!.mode, 'manual')
  assert.equal(byName['.cursorrules']!.mode, 'always')
})

test('nested .cursor/rules scope globs to their folder', () => {
  const root = project({ 'apps/web/.cursor/rules/ui.mdc': '---\nglobs: "*.tsx"\n---\nWeb UI rule.' })
  const [rule] = discoverRules(root, opts)
  assert.deepEqual(rule!.globs, ['apps/web/**/*.tsx'])
})

test('copilot, windsurf, cline, kiro, roo, gemini', () => {
  const root = project({
    '.github/copilot-instructions.md': 'Copilot main.',
    '.github/instructions/py.instructions.md': '---\napplyTo: "**/*.py"\n---\nType hints everywhere.',
    '.github/instructions/all.instructions.md': '---\napplyTo: "**"\n---\nAlways.',
    '.windsurf/rules/api.md': '---\ntrigger: glob\nglobs: api/**\n---\nREST rules.',
    '.windsurf/rules/think.md': '---\ntrigger: model_decision\ndescription: When designing APIs\n---\nThink first.',
    '.clinerules/01-general.md': 'Cline general.',
    '.kiro/steering/tests.md': '---\ninclusion: fileMatch\nfileMatchPattern: "**/*.test.ts"\n---\nUse vitest.',
    '.roo/rules/roo.md': 'Roo rule.',
    'GEMINI.md': 'Gemini rule.',
  })
  const modes = Object.fromEntries(discoverRules(root, opts).map(r => [r.name, r.mode]))
  assert.deepEqual(modes, {
    '.github/copilot-instructions.md': 'always',
    '.github/instructions/all.instructions.md': 'always',
    '.github/instructions/py.instructions.md': 'glob',
    '.windsurf/rules/api.md': 'glob',
    '.windsurf/rules/think.md': 'requested',
    '.clinerules/01-general.md': 'always',
    '.kiro/steering/tests.md': 'glob',
    '.roo/rules/roo.md': 'always',
    'GEMINI.md': 'always',
  })
})

test('duplicates of AGENTS.md and of each other are dropped', () => {
  const root = project({ 'AGENTS.md': 'Same text.', 'GEMINI.md': 'Same text.', '.cursorrules': 'Other.', '.windsurfrules': 'Other.' })
  assert.deepEqual(discoverRules(root, opts).map(r => r.name), ['.cursorrules'])
})

test('sources can be disabled', () => {
  const root = project({ '.cursorrules': 'x', 'GEMINI.md': 'y' })
  assert.deepEqual(discoverRules(root, { ...opts, sources: ['gemini'] }).map(r => r.name), ['GEMINI.md'])
})

test('baseline rendering respects the byte budget and lists the rest', () => {
  const root = project({
    '.cursor/rules/a.mdc': '---\nalwaysApply: true\n---\n' + 'a'.repeat(100),
    '.cursor/rules/b.mdc': '---\nalwaysApply: true\n---\n' + 'b'.repeat(5000),
    '.cursor/rules/c.mdc': '---\nglobs: "*.go"\ndescription: Go style\n---\nGo rule.',
  })
  const out = renderBaseline(discoverRules(root, opts), 1000, 'project_rule')
  assert.deepEqual(out.included, ['.cursor/rules/a.mdc'])
  assert.deepEqual(out.overflow, ['.cursor/rules/b.mdc'])
  assert.match(out.text, /\.cursor\/rules\/c\.mdc \(applies to \*\.go\): Go style/)
  assert.match(out.text, /project_rule/)
})

test('rendering omits reader tool instructions when toolName is empty', () => {
  const root = project({
    '.cursor/rules/a.mdc': '---\nalwaysApply: true\n---\n' + 'a'.repeat(5000),
    '.cursor/rules/b.mdc': '---\nglobs: "*.ts"\ndescription: TS style\n---\nUse strict types.',
  })
  const rules = discoverRules(root, opts)
  const baseline = renderBaseline(rules, 1000, '')
  assert.doesNotMatch(baseline.text, /``/)
  assert.doesNotMatch(baseline.text, /tool when it is relevant/)
  assert.match(baseline.text, /\.cursor\/rules\/b\.mdc/)

  const attached = renderAttached(rules, 'src/app.ts', 100, '')
  assert.doesNotMatch(attached.text, /``/)
  assert.match(attached.text, /Also applies \(too long to inline\)/)
})

test('commas inside braces and quotes do not split a glob', () => {
  const globs = (line: string): string[] => globList(parseFrontmatter(`---\nglobs: ${line}\n---\n`).data.globs)
  assert.deepEqual(globs('src/**/*.{ts,tsx}'), ['src/**/*.{ts,tsx}'])
  assert.deepEqual(globs('"**/*.{ts,tsx}", docs/**'), ['**/*.{ts,tsx}', 'docs/**'])
  assert.deepEqual(globs('"*.ts", "*.tsx"'), ['*.ts', '*.tsx'])
  assert.deepEqual(globs('["**/*.{ts,tsx}", \'*.vue\']'), ['**/*.{ts,tsx}', '*.vue'])
  const root = project({ '.github/instructions/ts.instructions.md': '---\napplyTo: "**/*.{ts,tsx}"\n---\nStrict types.' })
  const [rule] = discoverRules(root, opts)
  assert.deepEqual(['src/a.ts', 'b.tsx', 'c.js'].map(p => matchesAny(p, rule!.globs)), [true, true, false])
})

test('a glob that is not a valid pattern matches nothing instead of throwing', () => {
  for (const glob of ['src/{a,b', 'app/[user-id]/**']) assert.equal(matchesAny('src/a.ts', [glob]), false, glob)
})

test('front matter: comments after a value, and block text', () => {
  const { data } = parseFrontmatter('---\nalwaysApply: true # keep\nglobs: "*.ts" # code\ndescription: >-\n  Database\n  migrations\ntitle: Issue #12 # x\n---\n')
  assert.deepEqual(data, { alwaysApply: true, globs: '*.ts', description: 'Database migrations', title: 'Issue #12 # x' })
})

test('nested rules accept ./ globs', () => {
  const root = project({ 'apps/web/.cursor/rules/ui.mdc': '---\nglobs: ./src/**\n---\nWeb UI rule.' })
  assert.deepEqual(discoverRules(root, opts)[0]!.globs, ['apps/web/src/**'])
})

test('the reader tool prefers the rule whose whole name was asked for', async () => {
  const root = project({ '.cursor/rules/code-style.mdc': 'Code style rule.', '.cursor/rules/style.mdc': 'Style rule.' })
  let tool: { execute(args: { name: string }, exec: unknown): Promise<{ name: string }> } | undefined
  apply({ on: () => {}, tools: { register: (t: typeof tool) => { tool = t } } } as never, { sources: [...RULE_SOURCES], maxBaselineBytes: 1000, maxAttachBytes: 1000, maxFileBytes: 1000, toolName: 'project_rule', touchTools: ['read'], cacheMs: 0 })
  const read = async (name: string): Promise<string> => (await tool!.execute({ name }, { agent: { session: { header: { cwd: root } } } })).name
  assert.equal(await read('style'), '.cursor/rules/style.mdc')
  assert.equal(await read('code-style'), '.cursor/rules/code-style.mdc')
})
