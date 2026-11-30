// Schema-level tests for the custom inline nodes (wikilink, mention) and the
// link input rule, run inside a real headless Milkdown editor so parseDOM /
// toDOM / markdown runners / input rules are exercised as in production.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { DOMParser as PMDOMParser, DOMSerializer } from '@milkdown/kit/prose/model'
import { TextSelection } from '@milkdown/kit/prose/state'
import { wikilink } from './wikilink'
import { mention } from './mention'
import { linkInputRule } from './linkInputRule'
import { makeEditor, typeText, findNodes } from './__tests__/milkdownTestUtils'

let env
beforeAll(async () => {
  env = await makeEditor('start', [wikilink, mention, linkInputRule])
})
afterAll(async () => {
  await env.destroy()
})

function setDoc(text) {
  const { view, schema } = env
  const para = schema.nodes.paragraph.create(null, text ? schema.text(text) : null)
  const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, para)
  tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1))
  view.dispatch(tr)
}

function serializeNode(node) {
  return DOMSerializer.fromSchema(env.schema).serializeNode(node)
}

function parseHTML(html) {
  const dom = document.createElement('div')
  dom.innerHTML = html
  return PMDOMParser.fromSchema(env.schema).parse(dom)
}

describe('wikilink node', () => {
  it('round-trips markdown wikilinks and transclusions', async () => {
    const local = await makeEditor('a [[abc|Alpha]] b ![[def]] c', [wikilink])
    const links = findNodes(local.view.state.doc, 'wikilink').map((n) => n.node.attrs)
    expect(links).toEqual([
      { slug: 'abc', display: 'Alpha', transclusion: false },
      { slug: 'def', display: '', transclusion: true },
    ])
    expect(local.serialize().trim()).toBe('a [[abc|Alpha]] b ![[def]] c')
    await local.destroy()
  })

  it('toDOM renders a link with display text and data attributes', () => {
    const el = serializeNode(env.schema.nodes.wikilink.create({ slug: 'a b', display: 'Title' }))
    expect(el.tagName).toBe('A')
    expect(el.getAttribute('href')).toBe('/page/a%20b')
    expect(el.textContent).toBe('Title')
    expect(el.className).toBe('wikilink-node')
    expect(el.getAttribute('contenteditable')).toBe('false')
    expect(el.dataset.transclusion).toBe('false')
  })

  it('toDOM falls back to the slug and marks transclusions', () => {
    const el = serializeNode(env.schema.nodes.wikilink.create({ slug: 'xyz', transclusion: true }))
    expect(el.className).toBe('wikilink-node wikilink-transclusion')
    expect(el.textContent).toBe('\u{1F4C4} xyz')
  })

  it('parseDOM keeps a pasted wikilink as a node, not a link mark', () => {
    const doc = parseHTML(
      '<p><a data-wikilink="true" data-slug="s1" data-display="D" data-transclusion="true" href="/page/s1">x</a>' +
        '<a data-wikilink="true">y</a></p>',
    )
    const attrs = findNodes(doc, 'wikilink').map((n) => n.node.attrs)
    expect(attrs).toEqual([
      { slug: 's1', display: 'D', transclusion: true },
      { slug: '', display: '', transclusion: false },
    ])
  })

  it('input rule turns typed [[slug|text]] into a node', () => {
    setDoc('see ')
    typeText(env.view, '[[ my-slug | Shown ]]')
    const nodes = findNodes(env.view.state.doc, 'wikilink')
    expect(nodes).toHaveLength(1)
    expect(nodes[0].node.attrs).toEqual({ slug: 'my-slug', display: 'Shown', transclusion: false })
    expect(env.view.state.doc.textContent).toBe('see ')
  })

  it('input rule handles transclusion without display text', () => {
    setDoc('')
    typeText(env.view, '![[page]]')
    const [n] = findNodes(env.view.state.doc, 'wikilink')
    expect(n.node.attrs).toEqual({ slug: 'page', display: '', transclusion: true })
  })
})

describe('mention node', () => {
  it('round-trips user and group mentions through markdown', async () => {
    const local = await makeEditor('hi @alice and @@devs', [mention])
    const attrs = findNodes(local.view.state.doc, 'mention').map((n) => n.node.attrs)
    expect(attrs).toEqual([
      { name: 'alice', group: false },
      { name: 'devs', group: true },
    ])
    expect(local.serialize().trim()).toBe('hi @alice and @@devs')
    await local.destroy()
  })

  it('toDOM renders the sigil and kind class', () => {
    const user = serializeNode(env.schema.nodes.mention.create({ name: 'bob' }))
    expect(user.textContent).toBe('@bob')
    expect(user.className).toBe('mention mention-user')
    expect(user.dataset.groupMention).toBe('false')
    const group = serializeNode(env.schema.nodes.mention.create({ name: 'ops', group: true }))
    expect(group.textContent).toBe('@@ops')
    expect(group.className).toBe('mention mention-group')
  })

  it('parseDOM reads name and group flag', () => {
    const doc = parseHTML(
      '<p><span data-mention="true" data-name="ann" data-group-mention="false">@ann</span>' +
        '<span data-mention="true" data-group-mention="true">@@</span></p>',
    )
    expect(findNodes(doc, 'mention').map((n) => n.node.attrs)).toEqual([
      { name: 'ann', group: false },
      { name: '', group: true },
    ])
  })
})

describe('link input rule', () => {
  it('turns [text](url) into a link mark', () => {
    setDoc('go ')
    typeText(env.view, '[docs](https://x.y/z)')
    const para = env.view.state.doc.firstChild
    expect(para.textContent).toBe('go docs')
    const linked = para.child(1)
    expect(linked.text).toBe('docs')
    expect(linked.marks[0].type.name).toBe('link')
    expect(linked.marks[0].attrs).toMatchObject({ href: 'https://x.y/z', title: '' })
    // Typing after the link does not extend it
    typeText(env.view, '!')
    expect(env.view.state.doc.firstChild.lastChild.marks).toHaveLength(0)
    expect(env.serialize().trim()).toBe('go [docs](https://x.y/z)!')
  })

  it('keeps the optional title', () => {
    setDoc('')
    typeText(env.view, '[t](u "hello")')
    const linked = env.view.state.doc.firstChild.firstChild
    expect(linked.marks[0].attrs.title).toBe('hello')
  })

  it('leaves image syntax alone', () => {
    setDoc('')
    typeText(env.view, '![alt](pic.png)')
    const para = env.view.state.doc.firstChild
    expect(para.textContent).toBe('![alt](pic.png)')
    expect(para.firstChild.marks).toHaveLength(0)
  })
})
