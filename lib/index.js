'use strict'

const fs = require('node:fs')
const path = require('node:path')

const PACKAGE_ID = '@antora-supplemental/antora-search-chat'
const UI_ROOT = path.join(__dirname, '..', 'ui')

function extensionConfigFromPlaybook (playbook) {
  for (const ext of playbook.antora?.extensions || []) {
    if (typeof ext !== 'object') continue
    const req = String(ext.require || '')
    if (
      req.includes('antora-search-chat') ||
      req.includes('packages/antora-search-chat')
    ) {
      const { require: _r, enabled: _e, id: _i, ...config } = ext
      return config
    }
    // Antora lowercases extension config keys in the playbook model.
    const sc = ext.searchChat || ext.searchchat
    if (req.includes('facto-stack') && sc && typeof sc === 'object') {
      return { ...sc }
    }
  }
  return {}
}

function playbookRequiresFactoStack (playbook) {
  return (playbook.antora?.extensions || []).some((ext) => {
    const req = typeof ext === 'string' ? ext : String(ext?.require || '')
    return req.includes('facto-stack')
  })
}

function walkFiles (dir, base = dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, base))
    } else if (entry.isFile()) {
      out.push(path.relative(base, full).split(path.sep).join('/'))
    }
  }
  return out
}

function addOrReplacePartial (uiCatalog, stem, relPath, contents) {
  const existing = uiCatalog.findByType('partial').find((f) => f.stem === stem)
  if (existing) {
    existing.contents = contents
    return
  }
  uiCatalog.addFile({
    contents,
    path: relPath,
    stem,
    type: 'partial',
  })
}

function addOrReplaceAsset (uiCatalog, uiOutputDir, relPath, contents) {
  const existing = uiCatalog.findByType('asset').find((f) => f.path === relPath)
  if (existing) {
    existing.contents = contents
    return
  }
  const dirname = path.posix.dirname(relPath)
  const basename = path.posix.basename(relPath)
  const outDir = dirname === '.' ? uiOutputDir : `${uiOutputDir}/${dirname}`
  uiCatalog.addFile({
    contents,
    type: 'asset',
    path: relPath,
    out: {
      dirname: outDir,
      path: `${outDir}/${basename}`,
      basename,
    },
  })
}

function appendStylesheetLink (uiCatalog, href) {
  const head = uiCatalog.findByType('partial').find((f) => f.stem === 'head-meta')
  if (!head) return
  const body = Buffer.isBuffer(head.contents)
    ? head.contents.toString('utf8')
    : String(head.contents || '')
  const tag = `<link rel="stylesheet" href="{{{uiRootPath}}}/${href}">`
  if (body.includes(href)) return
  head.contents = Buffer.from(`${body.trim()}\n${tag}\n`)
}

function appendFooterScript (uiCatalog, src) {
  const foot = uiCatalog.findByType('partial').find((f) => f.stem === 'footer-scripts')
  if (!foot) return
  const body = Buffer.isBuffer(foot.contents)
    ? foot.contents.toString('utf8')
    : String(foot.contents || '')
  const tag = `<script src="{{{uiRootPath}}}/${src}"></script>`
  // Match this src specifically — a shared marker made the 2nd append a no-op
  // (config.js injected, site-search-chat.js skipped → "/" shortcut dead).
  if (body.includes(src) || body.includes(tag)) return
  foot.contents = Buffer.from(`${body.trim()}\n${tag}\n`)
}

/**
 * Whether Ask / AI is configured & enabled for omnibox placeholder UX.
 * Explicit ask_enabled / askEnabled wins; otherwise true when backend_url or
 * local_assist is set. site.keys.askEnabled is a theme-side mirror (see docs).
 */
function resolveAskEnabled (config) {
  if (config.ask_enabled === false || config.askEnabled === false) return false
  if (config.ask_enabled === true || config.askEnabled === true) return true
  const backend = config.backend_url || config.backendUrl || ''
  const local = config.local_assist === true || config.localAssist === true
  return Boolean(backend) || local
}

/** Semantic level: explicit flag only — the hybrid engine is not bundled yet. */
function resolveSemanticEnabled (config) {
  if (config.semantic_enabled === false || config.semanticEnabled === false) return false
  if (config.semantic_enabled === true || config.semanticEnabled === true) return true
  return Boolean(config.semantic_backend_url || config.semanticBackendUrl || '')
}

/** Placement: `dock` (sticky in-flow bar above the footer, default) or `navbar` (top bar). */
function resolvePlacement (config) {
  const p = String(config.placement || 'dock').toLowerCase()
  if (p === 'navbar' || p === 'top' || p === 'header') return 'navbar'
  return 'dock'
}

/**
 * Which search UI renders results: `search-chat` (default; this package's
 * engine with tiered ranking, breadcrumbs and a full results page) or `lunr`
 * (stock @antora/lunr-extension search-ui.js dropdown, pre-0.2 behavior).
 */
function resolveSearchUi (config) {
  const v = String(config.search_ui || config.searchUi || config.searchui || 'search-chat').toLowerCase()
  return v === 'lunr' ? 'lunr' : 'search-chat'
}

const DEFAULT_RESULTS_PAGE = Object.freeze({
  module: 'ROOT',
  relative: 'search.adoc',
  title: 'Search results',
})

/**
 * Full results page config. `results_page: false` turns it off (Enter then
 * falls back to Ask, as before). An object picks where the generated page
 * lives: { component, version, module, path, title }. Component/version
 * default to the site start page's component version.
 */
function resolveResultsPage (config) {
  if (resolveSearchUi(config) === 'lunr') return null
  const raw = config.results_page ?? config.resultsPage ?? config.resultspage
  if (raw === false || raw === 'false') return null
  const obj = raw && typeof raw === 'object' ? raw : {}
  let relative = String(obj.path || obj.relative || DEFAULT_RESULTS_PAGE.relative).replace(/^\/+/, '')
  if (!/\.adoc$/.test(relative)) relative = relative.replace(/\.html$/, '') + '.adoc'
  return {
    component: obj.component ? String(obj.component) : '',
    version: obj.version != null ? String(obj.version) : null,
    module: String(obj.module || DEFAULT_RESULTS_PAGE.module),
    relative,
    title: String(obj.title || DEFAULT_RESULTS_PAGE.title),
  }
}

function resolvePositiveInt (value, fallback) {
  const n = parseInt(value, 10)
  return n > 0 ? n : fallback
}

/** Visible query hint (slash shortcut is rendered separately in the overlay). */
function buildQueryPlaceholder (askEnabled, semanticEnabled) {
  const main = semanticEnabled ? 'Search by meaning' : 'Search by keyword'
  if (askEnabled) return `${main}, or ask...`
  return `${main}...`
}

/**
 * Bake capability flags into the partial. Placeholder reflects enabled levels.
 */
function applyAskEnabledToPartial (contents, askEnabled, semanticEnabled = false, placement = 'dock') {
  let html = Buffer.isBuffer(contents) ? contents.toString('utf8') : String(contents || '')
  const queryPlaceholder = `${buildQueryPlaceholder(askEnabled, semanticEnabled)} /`
  html = html.replace(
    /data-ask-enabled="(?:true|false)"/,
    `data-ask-enabled="${askEnabled ? 'true' : 'false'}"`
  )
  html = html.replace(
    /data-semantic-enabled="(?:true|false)"/,
    `data-semantic-enabled="${semanticEnabled ? 'true' : 'false'}"`
  )
  // Global: a header comment must not be the only data-placement match.
  html = html.replace(/data-placement="(?:navbar|dock)"/g, `data-placement="${placement}"`)
  html = html.replace(
    /(id="search-input"[\s\S]*?placeholder=")[^"]*(")/,
    '$1$2'
  )
  html = html.replace(
    /(id="search-input"[\s\S]*?aria-label=")[^"]*(")/,
    `$1${queryPlaceholder}$2`
  )
  html = html.replace(
    /(<span class="valentus-search-ph-main"[^>]*>)[^<]*(<\/span>)/,
    `$1${buildQueryPlaceholder(askEnabled, semanticEnabled)}$2`
  )
  return Buffer.from(html)
}

function buildRuntimeConfig (config, resultsUrl = '') {
  const askEnabled = resolveAskEnabled(config)
  const semanticEnabled = resolveSemanticEnabled(config)
  return {
    backendUrl: config.backend_url || config.backendUrl || '',
    defaultTab: config.default_tab || config.defaultTab || 'search',
    askPlaceholder: config.ask_placeholder || config.askPlaceholder || 'Ask about this site…',
    askEnabled,
    semanticEnabled,
    placement: resolvePlacement(config),
    levels: { semantic: semanticEnabled, chat: askEnabled },
    localAssist: config.local_assist === true || config.localAssist === true,
    searchUi: resolveSearchUi(config),
    resultsUrl: resultsUrl || '',
    dropdownLimit: resolvePositiveInt(config.dropdown_limit ?? config.dropdownLimit, 8),
  }
}

function injectRuntimeConfig (uiCatalog, uiOutputDir, config, resultsUrl = '') {
  const payload = buildRuntimeConfig(config, resultsUrl)
  const js = `window.__ADT_SEARCH_CHAT__ = ${JSON.stringify(payload)};\n`
  addOrReplaceAsset(
    uiCatalog,
    uiOutputDir,
    'js/site-search-chat-config.js',
    Buffer.from(js)
  )
}

/**
 * Replace lunr's search-scripts partial: keep lunr.js, the language pack and
 * the generated search-index.js, but load this package's engine (which
 * defines antoraSearch.initSearch) instead of lunr's search-ui.js.
 */
function buildSearchScriptsPartial (snippetLength = 160) {
  return [
    '<script src="{{{uiRootPath}}}/js/vendor/lunr.js"></script>',
    '{{#if env.SITE_SEARCH_LANGUAGES}}',
    '<script src="{{{uiRootPath}}}/js/vendor/lunr-languages.js"></script>',
    '{{/if}}',
    '<script src="{{{uiRootPath}}}/js/site-search-engine.js" id="search-ui-script" data-site-root-path="{{{siteRootPath}}}" ' +
      `data-snippet-length="${Number(snippetLength) || 160}" data-stylesheet="{{{uiRootPath}}}/css/search.css"></script>`,
    '<script async src="{{{siteRootPath}}}/site-search-crumbs.js"></script>',
    '<script async src="{{{siteRootPath}}}/search-index.js"></script>',
    '',
  ].join('\n')
}

function buildResultsPageSource (title) {
  return [
    `= ${title}`,
    ':noindex:',
    ':page-pagination!:',
    '',
    '++++',
    '<div class="valentus-search-full" data-valentus-search-full-results>',
    '<noscript><p>Search needs JavaScript. Use the search box once scripts are enabled.</p></noscript>',
    '</div>',
    '++++',
    '',
  ].join('\n')
}

/** Component version the generated results page belongs to. */
function resolveResultsComponentVersion (contentCatalog, resultsPage) {
  if (resultsPage.component) {
    const component = contentCatalog.getComponent(resultsPage.component)
    if (!component) return null
    const version = resultsPage.version == null
      ? component.latest
      : component.versions.find((v) => v.version === resultsPage.version)
    return version ? { component: component.name, version: version.version } : null
  }
  const start = contentCatalog.getSiteStartPage?.()
  if (start?.src?.component) return { component: start.src.component, version: start.src.version }
  const first = contentCatalog.getComponents()[0]
  return first?.latest ? { component: first.name, version: first.latest.version } : null
}

/**
 * Add the full results page to the content catalog (once). Returns its
 * site-relative URL, or '' when no component can host it. An author page at
 * the same path wins; it should contain the data-valentus-search-full-results div.
 */
function addResultsPage (contentCatalog, resultsPage, logger) {
  const target = resolveResultsComponentVersion(contentCatalog, resultsPage)
  if (!target) {
    logger?.warn?.('results page: no component version to host it; Enter keeps the Ask behavior')
    return ''
  }
  const src = {
    component: target.component,
    version: target.version,
    module: resultsPage.module,
    family: 'page',
    relative: resultsPage.relative,
  }
  const existing = contentCatalog.getById?.(src)
  if (existing) {
    logger?.info?.(`results page: using the existing page ${existing.pub?.url}`)
    return existing.pub?.url || ''
  }
  const file = contentCatalog.addFile({
    contents: Buffer.from(buildResultsPageSource(resultsPage.title)),
    path: `${PACKAGE_ID}/${resultsPage.module}/pages/${resultsPage.relative}`,
    src,
  })
  return file.pub?.url || ''
}

function stripTags (html) {
  return String(html == null ? '' : html)
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * url → nav ancestor titles, from every component version's navigation.
 * The page itself is not included (the hit row shows it as its title).
 */
function buildBreadcrumbMap (contentCatalog, navigationCatalog) {
  const map = {}
  if (!navigationCatalog || typeof navigationCatalog.getNavigation !== 'function') return map
  function walk (items, trail) {
    for (const item of items || []) {
      const label = stripTags(item.content)
      if (item.urlType === 'internal' && item.url) {
        const url = item.hash ? item.url.slice(0, item.url.length - item.hash.length) : item.url
        if (!(url in map)) map[url] = trail.slice()
      }
      if (item.items && item.items.length) walk(item.items, label ? trail.concat(label) : trail)
    }
  }
  for (const component of contentCatalog.getComponents()) {
    for (const cv of component.versions) {
      const menus = navigationCatalog.getNavigation(component.name, cv.version) || []
      for (const menu of menus) {
        const menuLabel = stripTags(menu.content)
        walk(menu.items, menuLabel ? [menuLabel] : [])
      }
    }
  }
  return map
}

function createCrumbsFile (map) {
  return {
    mediaType: 'application/javascript',
    contents: Buffer.from(`window.__VALENTUS_SEARCH_CRUMBS__ = ${JSON.stringify(map)};\n`),
    src: { stem: 'site-search-crumbs' },
    out: { path: 'site-search-crumbs.js' },
    pub: { url: '/site-search-crumbs.js', rootPath: '' },
  }
}

/**
 * Antora extension: enhance lunr with a Search / Ask omnibox (product target).
 * Phase 1 stub may still use tabbed panels. Does not fork lunr index generation.
 */
/** facto-stack registers members with a { config, playbook } payload; direct
 * Antora registration passes the config object itself. Unwrap either shape. */
function unwrapConfig (ctx) {
  if (!ctx || typeof ctx !== 'object') return {}
  const inner = ctx.config && typeof ctx.config === 'object' && !Array.isArray(ctx.config) ? ctx.config : null
  return inner ? { ...inner } : { ...ctx }
}

module.exports = {
  addResultsPage,
  buildBreadcrumbMap,
  buildQueryPlaceholder,
  buildResultsPageSource,
  buildRuntimeConfig,
  buildSearchScriptsPartial,
  resolvePlacement,
  resolveResultsPage,
  resolveSearchUi,
  register: null,
}

module.exports.register = function register (context = {}) {
  const logger = this.getLogger(PACKAGE_ID)
  let config = unwrapConfig(context)
  let resultsUrl = ''

  this.on('playbookBuilt', ({ playbook }) => {
    config = { ...extensionConfigFromPlaybook(playbook), ...unwrapConfig(context) }
    if (config.enabled === false) {
      logger.info('disabled via enabled: false')
      return
    }
    // Lets header-content.hbs prefer {{> valentus-search-chat}} over the plain lunr field.
    process.env.SITE_SEARCH_CHAT = 'true'
    const hasLunr = (playbook.antora?.extensions || []).some((ext) => {
      const req = typeof ext === 'string' ? ext : String(ext?.require || '')
      return req.includes('lunr-extension')
    })
    const lunrViaFacto = !hasLunr && playbookRequiresFactoStack(playbook)
    if (!hasLunr && !lunrViaFacto) {
      logger.warn(
        'No @antora/lunr-extension found in antora.extensions. ' +
          'Search tab expects lunr; register lunr before antora-search-chat.'
      )
    } else if (lunrViaFacto) {
      logger.info('composing with lunr via @antora-supplemental/facto-stack (wrap, not fork)')
    } else {
      logger.info('composing with @antora/lunr-extension (wrap, not fork)')
    }
    if (!config.backend_url && !config.backendUrl) {
      logger.info('Ask backend stubbed (set backend_url for phase 2)')
    }
    logger.info(
      `askEnabled=${resolveAskEnabled(config)} (ask_enabled / backend_url / local_assist)`
    )
  })

  this.on('uiLoaded', ({ playbook, uiCatalog }) => {
    const cfg = { ...extensionConfigFromPlaybook(playbook), ...unwrapConfig(config) }
    if (cfg.enabled === false || cfg.ui === false) return

    const uiOutputDir = playbook.ui?.outputDir || '_'

    const askEnabled = resolveAskEnabled(cfg)
    const semanticEnabled = resolveSemanticEnabled(cfg)
    const placement = resolvePlacement(cfg)

    for (const rel of walkFiles(UI_ROOT)) {
      const full = path.join(UI_ROOT, rel)
      let contents = fs.readFileSync(full)
      if (rel.startsWith('partials/') && rel.endsWith('.hbs')) {
        const stem = path.basename(rel, '.hbs')
        if (stem === 'valentus-search-chat') {
          contents = applyAskEnabledToPartial(contents, askEnabled, semanticEnabled, placement)
        }
        addOrReplacePartial(uiCatalog, stem, rel, contents)
      } else {
        addOrReplaceAsset(uiCatalog, uiOutputDir, rel, contents)
      }
    }

    if (resolveSearchUi(cfg) === 'search-chat') {
      addOrReplacePartial(
        uiCatalog,
        'search-scripts',
        'partials/search-scripts.hbs',
        Buffer.from(buildSearchScriptsPartial(cfg.snippet_length ?? cfg.snippetLength))
      )
    }

    injectRuntimeConfig(uiCatalog, uiOutputDir, cfg, resultsUrl)
    appendStylesheetLink(uiCatalog, 'css/site-search-chat.css')
    appendFooterScript(uiCatalog, 'js/site-search-chat-config.js')
    appendFooterScript(uiCatalog, 'js/site-search-chat.js')

    logger.info('injected Search/Ask UI into catalog (owns .valentus-nav-search slot)')
  })

  this.on('contentClassified', ({ playbook, contentCatalog, uiCatalog }) => {
    const cfg = { ...extensionConfigFromPlaybook(playbook), ...unwrapConfig(config) }
    if (cfg.enabled === false || cfg.ui === false) return
    const resultsPage = resolveResultsPage(cfg)
    if (!resultsPage) return
    resultsUrl = addResultsPage(contentCatalog, resultsPage, logger)
    if (resultsUrl && uiCatalog) {
      injectRuntimeConfig(uiCatalog, playbook.ui?.outputDir || '_', cfg, resultsUrl)
      logger.info(`full results page at ${resultsUrl} (Enter in the search box opens it)`)
    }
  })

  this.on('navigationBuilt', ({ playbook, contentCatalog, navigationCatalog, siteCatalog }) => {
    const cfg = { ...extensionConfigFromPlaybook(playbook), ...unwrapConfig(config) }
    if (cfg.enabled === false || cfg.ui === false || resolveSearchUi(cfg) !== 'search-chat') return
    if (!siteCatalog || typeof siteCatalog.addFile !== 'function') return
    siteCatalog.addFile(createCrumbsFile(buildBreadcrumbMap(contentCatalog, navigationCatalog)))
  })
}
