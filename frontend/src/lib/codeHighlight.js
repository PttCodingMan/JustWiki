/**
 * Syntax highlighting for fenced code in the viewer, using Shiki.
 *
 * Colours come from a CSS-variables theme, so every wiki theme sets its own
 * inks in index.css (`--shiki-*`) and a theme switch needs no re-render.
 * The JavaScript regex engine is used instead of Oniguruma because the WASM
 * build would need `wasm-unsafe-eval` in the CSP.
 */

const THEME = 'wiki-ink'

// 只打包常見語言，每個語言各自拆成獨立 chunk、用到才載入
const GRAMMARS = {
  bash: () => import('shiki/langs/bash.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
}

const ALIASES = {
  'c++': 'cpp',
  dockerfile: 'docker',
  js: 'javascript',
  md: 'markdown',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'bash',
  shell: 'bash',
  ts: 'typescript',
  yml: 'yaml',
  zsh: 'bash',
}

/** Language names the viewer highlights; the editor offers them when naming a code block. */
export const HIGHLIGHT_LANGUAGES = Object.keys(GRAMMARS)

let highlighterPromise = null
const loadedGrammars = new Map()

function getHighlighter() {
  // shiki 只在頁面真的有程式碼區塊時才下載，不進主程式包
  highlighterPromise ??= Promise.all([import('shiki/core'), import('shiki/engine/javascript')]).then(
    ([{ createHighlighterCore, createCssVariablesTheme }, { createJavaScriptRegexEngine }]) =>
      createHighlighterCore({
        themes: [createCssVariablesTheme({ name: THEME })],
        langs: [],
        engine: createJavaScriptRegexEngine(),
      }),
  )
  return highlighterPromise
}

function loadGrammar(highlighter, lang) {
  if (!loadedGrammars.has(lang)) {
    loadedGrammars.set(lang, GRAMMARS[lang]().then((mod) => highlighter.loadLanguage(mod.default)))
  }
  return loadedGrammars.get(lang)
}

export function resolveLanguage(name) {
  const lang = ALIASES[name?.toLowerCase()] ?? name?.toLowerCase()
  return GRAMMARS[lang] ? lang : null
}

/**
 * Shiki tokens for `source` in the language named `name`, one array per line
 * (`{ content, color, fontStyle }`), or null for a language the viewer does
 * not highlight. The editor colours its code blocks from these too.
 */
export async function codeTokens(source, name) {
  const lang = resolveLanguage(name)
  if (!lang) return null
  const highlighter = await getHighlighter()
  await loadGrammar(highlighter, lang)
  return highlighter.codeToTokensBase(source, { lang, theme: THEME })
}

/**
 * Replace the text of a `<code class="language-…">` element with coloured
 * spans. Text is set through `textContent`, never HTML, so the output is safe
 * without another sanitising pass. Unknown languages are left untouched.
 */
export async function highlightCodeElement(codeEl) {
  const name = (codeEl.className.match(/language-([\w+#-]+)/) || [])[1]
  if (!resolveLanguage(name) || codeEl.dataset.highlighted) return
  const source = codeEl.textContent
  const lines = await codeTokens(source, name)
  // 等待期間頁面可能已換內容，舊節點就不要動
  if (!codeEl.isConnected || codeEl.textContent !== source) return

  const fragment = document.createDocumentFragment()
  lines.forEach((line, i) => {
    if (i > 0) fragment.append('\n')
    for (const token of line) {
      const span = document.createElement('span')
      span.textContent = token.content
      span.style.color = token.color
      if (token.fontStyle & 1) span.style.fontStyle = 'italic'
      fragment.append(span)
    }
  })
  codeEl.replaceChildren(fragment)
  codeEl.dataset.highlighted = 'true'
}
