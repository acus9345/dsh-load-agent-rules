import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverRules, RULE_SOURCES } from '../src/discover.ts'
import { parseFrontmatter, globList } from '../src/frontmatter.ts'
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

test('front matter: brace-expanded globs and quoted commas stay intact', () => {
  const scalarGlobs = parseFrontmatter('---\nglobs: "**/*.{ts,tsx}", tests/*.{js,ts}\n---\nRule.').data.globs
  assert.deepEqual(globList(scalarGlobs), ['**/*.{ts,tsx}', 'tests/*.{js,ts}'])

  const bothQuoted = parseFrontmatter('---\nglobs: "src/a,b.ts", "docs/*.md"\n---\nRule.').data.globs
  assert.deepEqual(globList(bothQuoted), ['src/a,b.ts', 'docs/*.md'])

  const arrayGlobs = parseFrontmatter('---\nglobs: ["src/**/*.{ts,tsx}", "*.md"]\n---\nRule.').data.globs
  assert.deepEqual(globList(arrayGlobs), ['src/**/*.{ts,tsx}', '*.md'])

  const bom = parseFrontmatter('\uFEFF---\nglobs: "**/*.{ts,tsx}"\n---\nBody')
  assert.deepEqual(globList(bom.data.globs), ['**/*.{ts,tsx}'])
  assert.equal(bom.body, 'Body')
})

test('front matter: apostrophes in bare paths and braces in character classes do not merge globs', () => {
  const rootA = project({
    '.cursor/rules/sample.mdc': "---\nglobs: src/what's-new.ts, docs/*.md\n---\nMUST APPLY\n",
  })
  const [ruleA] = discoverRules(rootA, opts)
  assert.equal(ruleA!.mode, 'glob')
  assert.deepEqual(ruleA!.globs, ["src/what's-new.ts", 'docs/*.md'])
  assert.equal(matchesAny("src/what's-new.ts", ruleA!.globs), true)
  assert.equal(matchesAny('docs/readme.md', ruleA!.globs), true)
  assert.equal(matchesAny('src/other.ts', ruleA!.globs), false)

  const rootB = project({
    '.cursor/rules/sample.mdc': '---\nglobs: src/[{].ts, docs/*.md\n---\nMUST APPLY\n',
  })
  const [ruleB] = discoverRules(rootB, opts)
  assert.equal(ruleB!.mode, 'glob')
  assert.deepEqual(ruleB!.globs, ['src/[{].ts', 'docs/*.md'])
  assert.equal(matchesAny('src/{.ts', ruleB!.globs), true)
  assert.equal(matchesAny('docs/readme.md', ruleB!.globs), true)
  assert.equal(matchesAny('src/other.ts', ruleB!.globs), false)

  assert.deepEqual(globList(parseFrontmatter('---\nglobs: src/[a,b].ts, src/{a,[}],b}.ts, docs/*.md\n---\n').data.globs), ['src/[a,b].ts', 'src/{a,[}],b}.ts', 'docs/*.md'])
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: src/{unclosed.ts, docs/*.md\n---\n').data.globs), ['src/{unclosed.ts', 'docs/*.md'])
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: src/a"b.ts, \'unclosed.ts, docs/*.md\n---\n').data.globs), ['src/a"b.ts', "'unclosed.ts", 'docs/*.md'])
})

test('front matter: unmatched [ does not cross glob separators into later character classes', () => {
  const root = project({
    '.cursor/rules/sample.mdc': '---\nglobs: src/[draft.ts, docs/[a-z].md\n---\nMUST APPLY\n',
  })
  const [rule] = discoverRules(root, opts)
  assert.equal(rule!.mode, 'glob')
  assert.deepEqual(rule!.globs, ['src/[draft.ts', 'docs/[a-z].md'])
  assert.equal(matchesAny('src/[draft.ts', rule!.globs), true)
  assert.equal(matchesAny('docs/a.md', rule!.globs), true)
  assert.equal(matchesAny('docs/1.md', rule!.globs), false)
  assert.equal(matchesAny('src/other.ts', rule!.globs), false)

  assert.deepEqual(globList(parseFrontmatter('---\nglobs: src/[draft.ts,docs/[a-z].md\n---\n').data.globs), ['src/[draft.ts', 'docs/[a-z].md'])
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: [draft.ts, [a-z].md\n---\n').data.globs), ['[draft.ts', '[a-z].md'])
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: [draft.ts,[a-z].md\n---\n').data.globs), ['[draft.ts', '[a-z].md'])
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: src/[draft.ts, docs/a].md\n---\n').data.globs), ['src/[draft.ts', 'docs/a].md'])
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: src/[a,b].ts, docs/[a-z].md\n---\n').data.globs), ['src/[a,b].ts', 'docs/[a-z].md'])
})

test('front matter: character-class comma with whitespace stays intact', () => {
  const root = project({
    '.cursor/rules/sample.mdc': '---\nglobs: src/[a, b].ts, docs/*.md\n---\nMUST APPLY\n',
  })
  const [rule] = discoverRules(root, opts)
  assert.equal(rule!.mode, 'glob')
  assert.deepEqual(rule!.globs, ['src/[a, b].ts', 'docs/*.md'])
  assert.equal(matchesAny('src/a.ts', rule!.globs), true)
  assert.equal(matchesAny('src/b.ts', rule!.globs), true)
  assert.equal(matchesAny('docs/readme.md', rule!.globs), true)
  assert.equal(matchesAny('src/c.ts', rule!.globs), false)

  assert.deepEqual(globList(parseFrontmatter('---\nglobs: [src/[a, b].ts, docs/*.md]\n---\n').data.globs), ['src/[a, b].ts', 'docs/*.md'])
  assert.deepEqual(globList(parseFrontmatter('---\nglobs: src/[a, b].ts, docs/[a-z].md\n---\n').data.globs), ['src/[a, b].ts', 'docs/[a-z].md'])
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

test('nested .cursor/rules scope globs, negations, and ./ prefixes to their folder', () => {
  const root = project({
    'apps/web/.cursor/rules/ui.mdc': '---\nglobs: "*.{ts,tsx}, !*.test.tsx, ./src/*.css"\n---\nWeb UI rule.',
  })
  const [rule] = discoverRules(root, opts)
  assert.deepEqual(rule!.globs, ['apps/web/**/*.{ts,tsx}', '!apps/web/**/*.test.tsx', 'apps/web/src/*.css'])
  assert.equal(matchesAny('apps/web/components/Button.tsx', rule!.globs), true)
  assert.equal(matchesAny('apps/web/components/Button.test.tsx', rule!.globs), false)
  assert.equal(matchesAny('apps/web/src/app.css', rule!.globs), true)
  assert.equal(matchesAny('apps/api/index.ts', rule!.globs), false)
})

test('copilot, windsurf, cline, kiro, roo, gemini, junie', () => {
  const root = project({
    '.github/copilot-instructions.md': 'Copilot main.',
    '.github/instructions/py.instructions.md': '---\napplyTo: "**/*.py"\n---\nType hints everywhere.',
    '.github/instructions/all.instructions.md': '---\napplyTo: "**"\n---\nAlways.',
    '.github/instructions/except.instructions.md': '---\napplyTo: "**, !dist/**"\n---\nNot dist.',
    '.windsurf/rules/api.md': '---\ntrigger: glob\nglobs: api/**\n---\nREST rules.',
    '.windsurf/rules/think.md': '---\ntrigger: model_decision\ndescription: When designing APIs\n---\nThink first.',
    '.clinerules/01-general.md': 'Cline general.',
    '.kiro/steering/tests.md': '---\ninclusion: fileMatch\nfileMatchPattern: "**/*.test.ts"\n---\nUse vitest.',
    '.roo/rules/roo.md': 'Roo rule.',
    'GEMINI.md': 'Gemini rule.',
    '.junie/guidelines.md': 'Junie rule.',
  })
  const modes = Object.fromEntries(discoverRules(root, opts).map(r => [r.name, r.mode]))
  assert.deepEqual(modes, {
    '.github/copilot-instructions.md': 'always',
    '.github/instructions/all.instructions.md': 'always',
    '.github/instructions/except.instructions.md': 'glob',
    '.github/instructions/py.instructions.md': 'glob',
    '.windsurf/rules/api.md': 'glob',
    '.windsurf/rules/think.md': 'requested',
    '.clinerules/01-general.md': 'always',
    '.kiro/steering/tests.md': 'glob',
    '.roo/rules/roo.md': 'always',
    'GEMINI.md': 'always',
    '.junie/guidelines.md': 'always',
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

test('rendering handles disabled toolName and attached rule overflow cleanly', () => {
  const root = project({
    '.cursor/rules/small.mdc': '---\nglobs: "*.ts"\ndescription: Small TS rule\n---\nSmall.',
    '.cursor/rules/big.mdc': '---\nglobs: "*.ts"\n---\n' + 'x'.repeat(2000),
  })
  const rules = discoverRules(root, opts)

  const baselineNoTool = renderBaseline(rules, 1000, '')
  assert.doesNotMatch(baselineNoTool.text, /``/)
  assert.match(baselineNoTool.text, /Read any of these files directly/)

  const attached = renderAttached(rules, 'src/a.ts', 500, 'project_rule')
  assert.deepEqual(attached.overflow, ['.cursor/rules/big.mdc'])
  assert.match(attached.text, /Small\./)
  assert.match(attached.text, /Also applies \(read with `project_rule`\): \.cursor\/rules\/big\.mdc/)

  const big = rules.find(r => r.name === '.cursor/rules/big.mdc')!
  const attachedAllOverflow = renderAttached([big], 'src/a.ts', 100, '')
  assert.doesNotMatch(attachedAllOverflow.text, /``/)
  assert.doesNotMatch(attachedAllOverflow.text, /\n\n\n/)
  assert.match(attachedAllOverflow.text, /Also applies \(too long to include here\): \.cursor\/rules\/big\.mdc/)
})
