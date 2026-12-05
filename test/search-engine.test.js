'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const engine = require('../ui/js/site-search-engine.js')

const { TIER } = engine

// Minimal lunr store shape: documents keyed by id, titles carry heading ids.
const store = {
  documents: {
    1: {
      id: 1,
      title: 'Changelog',
      url: '/tgc/changelog.html',
      component: 'tgc',
      version: '',
      text: 'Release notes for the tgc collector.',
      titles: [{ id: 1, text: 'tgc timeline theming', hash: '_tgc_timeline_theming' }],
    },
    2: {
      id: 2,
      title: 'tgc',
      url: '/tgc/index.html',
      component: 'tgc',
      version: '',
      text: 'tgc is a thread-local garbage collector for D.',
      titles: [{ id: 1, text: 'Install', hash: '_install' }],
    },
    3: {
      id: 3,
      title: 'Using tgc with dub',
      url: '/tgc/dub.html',
      component: 'tgc',
      version: '',
      text: 'Add tgc to dub.json.',
      titles: [{ id: 1, text: 'tgc', hash: '_tgc' }],
    },
    4: {
      id: 4,
      title: 'Overview',
      url: '/other/index.html',
      component: 'other',
      version: '2.0',
      text: 'Mentions tgc only in body text.',
      keyword: 'collectors',
      titles: [],
    },
  },
  componentVersions: {
    'tgc/': { title: 'TGC', displayVersion: 'default' },
    'other/2.0': { title: 'Other', displayVersion: '2.0' },
  },
}

// Lunr's own order put the changelog heading first (the bug Ryan reported).
const lunrResults = [
  { ref: '1-1', score: 9.1 },
  { ref: '1', score: 4 },
  { ref: '3', score: 3.5 },
  { ref: '3-1', score: 3.2 },
  { ref: '2', score: 3 },
  { ref: '4', score: 1.2 },
]

test('exact page title outranks exact and partial heading matches', () => {
  const hits = engine.rankResults('tgc', lunrResults, store)
  assert.deepEqual(
    hits.map((h) => h.ref),
    ['2', '3', '3-1', '1-1', '1', '4']
  )
  assert.equal(hits[0].tier, TIER.EXACT_TITLE)
  assert.equal(hits[1].tier, TIER.TITLE)
  assert.equal(hits[2].tier, TIER.EXACT_HEADING)
  assert.equal(hits[3].tier, TIER.HEADING)
  assert.equal(hits[4].tier, TIER.CONTENT)
})

test('exact title match ignores case and AsciiDoc backticks', () => {
  const s = { documents: { 9: { id: 9, title: '`TGC`', url: '/x.html', component: 'c', version: '', titles: [] } }, componentVersions: {} }
  const [hit] = engine.rankResults('tgc', [{ ref: '9', score: 1 }], s)
  assert.equal(hit.tier, TIER.EXACT_TITLE)
})

test('dropdown keeps only strong (title / heading) matches and caps the count', () => {
  const hits = engine.rankResults('tgc', lunrResults, store)
  const strong = engine.strongHits(hits, 8)
  assert.deepEqual(strong.map((h) => h.ref), ['2', '3', '3-1', '1-1'])
  assert.equal(engine.strongHits(hits, 2).length, 2)
})

test('typeahead prefixes count as title matches', () => {
  const hits = engine.rankResults('tg', [{ ref: '2', score: 1 }, { ref: '1', score: 2 }], store)
  assert.equal(hits[0].ref, '2')
  assert.equal(hits[0].tier, TIER.TITLE)
  assert.equal(hits[1].tier, TIER.CONTENT)
})

test('keyword matches rank between headings and body text', () => {
  const hits = engine.rankResults('collectors', [{ ref: '4', score: 1 }, { ref: '2', score: 5 }], store)
  assert.equal(hits[0].ref, '4')
  assert.equal(hits[0].tier, TIER.KEYWORD)
})

test('groupHits splits title, heading and content matches for the results page', () => {
  const groups = engine.groupHits(engine.rankResults('tgc', lunrResults, store))
  assert.deepEqual(groups.title.map((h) => h.ref), ['2', '3'])
  assert.deepEqual(groups.heading.map((h) => h.ref), ['3-1', '1-1'])
  assert.deepEqual(groups.content.map((h) => h.ref), ['1', '4'])
})

test('scope filters by component and version', () => {
  const all = engine.rankResults('tgc', lunrResults, store, { scope: 'all' })
  const comp = engine.rankResults('tgc', lunrResults, store, { scope: 'component', component: 'other' })
  const ver = engine.rankResults('tgc', lunrResults, store, { scope: 'version', component: 'other', version: '1.0' })
  assert.equal(all.length, 6)
  assert.deepEqual(comp.map((h) => h.ref), ['4'])
  assert.equal(ver.length, 0)
})

test('breadcrumb uses nav ancestors and appends the page for heading hits', () => {
  const crumbs = { '/tgc/changelog.html': ['TGC', 'Project'] }
  const [pageHit] = engine.rankResults('changelog', [{ ref: '1', score: 1 }], store)
  assert.deepEqual(engine.breadcrumbFor(pageHit, crumbs), ['TGC', 'Project'])
  const [headingHit] = engine.rankResults('timeline', [{ ref: '1-1', score: 1 }], store)
  assert.deepEqual(engine.breadcrumbFor(headingHit, crumbs), ['TGC', 'Project', 'Changelog'])
  assert.deepEqual(engine.breadcrumbFor(headingHit, null), ['Changelog'])
})

test('component key shows the version only for versioned components', () => {
  assert.deepEqual(engine.componentKey(store.documents[2], store), { title: 'TGC', version: '' })
  assert.deepEqual(engine.componentKey(store.documents[4], store), { title: 'Other', version: '2.0' })
})

test('highlight marks word-prefix matches and windows long text', () => {
  const parts = engine.highlight('The tgc collector; atgc is not a match.', ['tgc'])
  assert.deepEqual(parts.filter((p) => p.mark).map((p) => p.text), ['tgc'])
  const long = 'x '.repeat(200) + 'needle here ' + 'y '.repeat(200)
  const windowed = engine.highlight(long, ['needle'], 60)
  const text = windowed.map((p) => p.text).join('')
  assert.ok(text.startsWith('\u2026') && text.endsWith('\u2026'))
  assert.ok(windowed.some((p) => p.mark && p.text === 'needle'))
  const word = engine.highlight('Source: Edit This page showcases code blocks and more text here', ['code'], 40)
  assert.ok(!/\u2026[a-z]{1,3}:/.test(word.map((p) => p.text).join('')))
})

test('results URL round-trips query and scope', () => {
  const href = engine.resultsHref('../home/search.html', 'tgc theming', { scope: 'version', component: 'tgc', version: '1.0' })
  assert.equal(href, '../home/search.html?q=tgc%20theming&scope=version&component=tgc&version=1.0')
  const parsed = engine.parseResultsParams(href.slice(href.indexOf('?')))
  assert.equal(parsed.q, 'tgc theming')
  assert.deepEqual(parsed.scope, { scope: 'version', component: 'tgc', version: '1.0' })
  assert.equal(engine.resultsHref('/s.html', 'a', { scope: 'all' }), '/s.html?q=a')
  assert.equal(engine.parseResultsParams('?q=a+b').q, 'a b')
})

test('stripTags flattens nav HTML', () => {
  assert.equal(engine.stripTags('<code>tgc</code> &amp; more'), 'tgc & more')
})
