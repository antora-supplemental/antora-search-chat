'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {
  addResultsPage,
  buildBreadcrumbMap,
  buildResultsPageSource,
  buildRuntimeConfig,
  buildSearchScriptsPartial,
  resolveResultsPage,
  resolveSearchUi,
} = require('../lib/index.js')

const root = path.join(__dirname, '..')

function fakeCatalog ({ start = { component: 'home', version: '' }, existing = null } = {}) {
  const added = []
  return {
    added,
    getSiteStartPage: () => (start ? { src: start } : undefined),
    getComponents: () => [
      { name: 'home', latest: { version: '' }, versions: [{ version: '' }] },
      { name: 'guide', latest: { version: '2.0' }, versions: [{ version: '2.0' }, { version: '1.0' }] },
    ],
    getComponent (name) {
      return this.getComponents().find((c) => c.name === name)
    },
    getById: (src) => (existing && existing.relative === src.relative ? { pub: { url: existing.url } } : undefined),
    addFile (file) {
      added.push(file)
      const stem = file.src.relative.replace(/\.adoc$/, '')
      const comp = file.src.component
      const ver = file.src.version ? `/${file.src.version}` : ''
      file.pub = { url: `/${comp}${ver}/${stem}.html` }
      return file
    },
  }
}

test('search UI defaults to the bundled engine; lunr opts out', () => {
  assert.equal(resolveSearchUi({}), 'search-chat')
  assert.equal(resolveSearchUi({ search_ui: 'lunr' }), 'lunr')
  assert.equal(resolveResultsPage({ search_ui: 'lunr' }), null)
})

test('results page is on by default and can be disabled or moved', () => {
  assert.deepEqual(resolveResultsPage({}), {
    component: '', version: null, module: 'ROOT', relative: 'search.adoc', title: 'Search results',
  })
  assert.equal(resolveResultsPage({ results_page: false }), null)
  const custom = resolveResultsPage({ results_page: { component: 'guide', version: '1.0', path: 'find.html', title: 'Find' } })
  assert.equal(custom.relative, 'find.adoc')
  assert.equal(custom.version, '1.0')
  assert.equal(custom.title, 'Find')
})

test('generated page lands in the start page component and is excluded from the index', () => {
  const catalog = fakeCatalog()
  const url = addResultsPage(catalog, resolveResultsPage({}), null)
  assert.equal(url, '/home/search.html')
  const [file] = catalog.added
  assert.deepEqual(file.src, { component: 'home', version: '', module: 'ROOT', family: 'page', relative: 'search.adoc' })
  const src = file.contents.toString()
  assert.match(src, /^= Search results$/m)
  assert.match(src, /^:noindex:$/m)
  assert.match(src, /data-valentus-search-full-results/)
})

test('explicit component/version and author-owned pages are respected', () => {
  const catalog = fakeCatalog()
  assert.equal(addResultsPage(catalog, resolveResultsPage({ results_page: { component: 'guide' } })), '/guide/2.0/search.html')
  assert.equal(addResultsPage(catalog, resolveResultsPage({ results_page: { component: 'nope' } }), null), '')
  const owned = fakeCatalog({ existing: { relative: 'search.adoc', url: '/home/search.html' } })
  assert.equal(addResultsPage(owned, resolveResultsPage({})), '/home/search.html')
  assert.equal(owned.added.length, 0)
})

test('without a start page the first component hosts the page', () => {
  const catalog = fakeCatalog({ start: null })
  assert.equal(addResultsPage(catalog, resolveResultsPage({})), '/home/search.html')
})

test('breadcrumb map collects nav ancestors per page URL', () => {
  const catalog = fakeCatalog()
  const nav = {
    getNavigation (component, version) {
      if (component !== 'guide' || version !== '2.0') return []
      return [{
        content: 'Guide',
        items: [{
          content: '<code>tgc</code>', url: '/guide/2.0/tgc/index.html', urlType: 'internal',
          items: [
            { content: 'Install', url: '/guide/2.0/tgc/install.html', urlType: 'internal' },
            { content: 'Section link', url: '/guide/2.0/tgc/install.html#opts', hash: '#opts', urlType: 'internal' },
            { content: 'External', url: 'https://example.org', urlType: 'external' },
          ],
        }],
      }]
    },
  }
  const map = buildBreadcrumbMap(catalog, nav)
  assert.deepEqual(map['/guide/2.0/tgc/index.html'], ['Guide'])
  assert.deepEqual(map['/guide/2.0/tgc/install.html'], ['Guide', 'tgc'])
  assert.equal(map['https://example.org'], undefined)
  assert.deepEqual(buildBreadcrumbMap(catalog, null), {})
})

test('search-scripts partial swaps lunr search-ui.js for the engine but keeps the index', () => {
  const hbs = buildSearchScriptsPartial(120)
  assert.match(hbs, /js\/vendor\/lunr\.js/)
  assert.match(hbs, /env\.SITE_SEARCH_LANGUAGES/)
  assert.match(hbs, /js\/site-search-engine\.js" id="search-ui-script"/)
  assert.match(hbs, /data-snippet-length="120"/)
  assert.match(hbs, /search-index\.js/)
  assert.match(hbs, /site-search-crumbs\.js/)
  assert.doesNotMatch(hbs, /js\/search-ui\.js/)
})

test('runtime config carries the results URL and dropdown limit', () => {
  const cfg = buildRuntimeConfig({ dropdown_limit: 5 }, '/home/search.html')
  assert.equal(cfg.resultsUrl, '/home/search.html')
  assert.equal(cfg.dropdownLimit, 5)
  assert.equal(cfg.searchUi, 'search-chat')
  assert.equal(buildRuntimeConfig({}).dropdownLimit, 8)
})

test('results page source is plain AsciiDoc with a passthrough mount', () => {
  const src = buildResultsPageSource('Find')
  assert.match(src, /^= Find\n/)
  assert.match(src, /\+\+\+\+\n<div class="valentus-search-full" data-valentus-search-full-results>/)
})

test('omnibox defers plain Enter to the engine and keeps Ctrl+Enter for Ask', () => {
  const js = fs.readFileSync(path.join(root, 'ui/js/site-search-chat.js'), 'utf8')
  assert.match(js, /e\.defaultPrevented && !\(e\.ctrlKey \|\| e\.metaKey\)/)
  assert.match(js, /valentus-search-scope-change/)
  assert.match(js, /data-valentus-search-engine/)
})

test('notices and the Enter hint render outside the scrolling hit list', () => {
  const js = fs.readFileSync(path.join(root, 'ui/js/site-search-engine.js'), 'utf8')
  const css = fs.readFileSync(path.join(root, 'ui/css/site-search-chat.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  // list, then footer, then notice are siblings appended to the menu
  const iList = js.indexOf('menu.appendChild(list)')
  const iMore = js.indexOf('menu.appendChild(more)')
  const iNotice = js.indexOf('menu.appendChild(notice)')
  assert.ok(iList > 0 && iList < iMore && iMore < iNotice)
  assert.match(css, /\.valentus-search-results__list\s*\{[^}]*overflow-y:\s*auto/)
  assert.match(css, /\[data-valentus-search-engine\][^{]*\{[^}]*overflow:\s*hidden !important/)
  assert.match(js, /Hit /)
  assert.match(js, /full search results page/)
})
