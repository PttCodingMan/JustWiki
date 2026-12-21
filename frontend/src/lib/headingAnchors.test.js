import { describe, expect, it } from 'vitest'
import cases from '../../../backend/tests/fixtures/ask/heading_anchors.json'
import { renderMarkdown } from './markdown'

// The backend computes the same ids for the sources of an answer
// (heading_ids in backend/app/services/markdown_text.py) and is tested
// against the same fixture, so a link to a section opens the right heading.

describe('heading ids shared with the backend', () => {
  it.each(cases)('$ids', ({ markdown, ids }) => {
    const rendered = [...renderMarkdown(markdown).matchAll(/<h[1-6] id="([^"]*)"/g)].map((m) => m[1])
    expect(rendered).toEqual(ids)
  })
})
