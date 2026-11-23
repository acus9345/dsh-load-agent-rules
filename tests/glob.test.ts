import { test } from 'node:test'
import assert from 'node:assert/strict'
import { globToRegExp, matchesAny } from '../src/shared/glob.ts'

test('globToRegExp and matchesAny handle wildcards, braces, character classes, and negations', () => {
  assert.equal(matchesAny('src/App.tsx', ['*.tsx']), true)
  assert.equal(matchesAny('src/App.ts', ['*.tsx']), false)
  assert.equal(matchesAny('src/nested/App.tsx', ['src/**/*.{ts,tsx}']), true)
  assert.equal(matchesAny('src/App.ts', ['src/**/*.{ts,tsx}']), true)
  assert.equal(matchesAny('src/App.css', ['src/**/*.{ts,tsx}']), false)
  assert.equal(matchesAny('src\\App.tsx', ['src/*.tsx']), true)
  assert.equal(matchesAny('src/a.ts', ['src/?.ts']), true)
  assert.equal(matchesAny('src/ab.ts', ['src/?.ts']), false)
  assert.equal(matchesAny('src/a1.ts', ['src/a[0-9].ts']), true)
  assert.equal(matchesAny('src/aa.ts', ['src/a[!0-9].ts']), true)
  assert.equal(matchesAny('src/a.test.ts', ['src/**/*.ts', '!src/**/*.test.ts']), false)
  assert.equal(matchesAny('src/a.ts', ['src/**/*.ts', '!src/**/*.test.ts']), true)
  assert.equal(matchesAny('docs/guide/intro.md', ['docs/']), true)
})

test('globToRegExp does not throw on unclosed braces or invalid character classes', () => {
  assert.equal(globToRegExp('src/{unclosed,a').test('src/{unclosed,a'), true)
  assert.equal(globToRegExp('src/{a,{b,c}').test('src/{a,b'), true)
  assert.equal(globToRegExp('src/[z-a].ts').test('src/[z-a].ts'), true)
  assert.equal(matchesAny('src/foo.ts', ['', '  ', '*.ts']), true)
})
