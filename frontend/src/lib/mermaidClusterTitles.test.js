import { describe, it, expect } from 'vitest'
import { liftClusterTitles } from './mermaidClusterTitles'

const SVG_NS = 'http://www.w3.org/2000/svg'

function render(markup) {
  const host = document.createElement('div')
  host.innerHTML = `<svg xmlns="${SVG_NS}">${markup}</svg>`
  document.body.appendChild(host)
  return host.querySelector('svg')
}

function cluster(id, { fill = '#f4f2ec', x = 24, y = 162 } = {}) {
  return `<g class="cluster" id="${id}"><rect style="fill: ${fill};" x="${x}" y="${y}" width="115" height="193"></rect><g class="cluster-label" transform="translate(65.5, ${y})"><foreignObject width="32" height="24"><div><span class="nodeLabel"><p>${id}</p></span></div></foreignObject></g></g>`
}

const LAYERS = `<g class="edges edgePath"><path class="flowchart-link"></path></g><g class="edgeLabels"></g><g class="nodes"><g class="node"></g></g>`

describe('liftClusterTitles', () => {
  it('draws subgraph titles above the edges so a line passing a title runs behind it', () => {
    const svg = render(`<g class="root"><g class="clusters">${cluster('backend')}</g>${LAYERS}</g>`)

    liftClusterTitles(svg)

    const root = svg.querySelector('g.root')
    const layers = [...root.children].map((g) => g.getAttribute('class'))
    expect(layers).toEqual(['clusters', 'edges edgePath', 'edgeLabels', 'cluster-titles', 'nodes'])
    expect(svg.querySelector('.clusters .cluster-label')).toBeNull()
    expect(svg.querySelector('.cluster-titles .cluster-label').textContent).toBe('backend')
  })

  it('keeps each title where Mermaid placed it', () => {
    const svg = render(`<g class="root"><g class="clusters">${cluster('backend')}</g>${LAYERS}</g>`)

    liftClusterTitles(svg)

    const label = svg.querySelector('.cluster-titles .cluster-label')
    expect(label.getAttribute('transform')).toBe('translate(65.5, 162)')
    expect(label.parentNode.getAttribute('transform')).toBeNull()
  })

  it('backs each title with its own subgraph fill, wider than the text', () => {
    const svg = render(
      `<g class="root"><g class="clusters">${cluster('outer', { fill: '#f4f2ec', y: 115 })}${cluster('inner', { fill: 'rgb(255, 0, 255)' })}</g>${LAYERS}</g>`,
    )

    liftClusterTitles(svg)

    const backings = [...svg.querySelectorAll('.cluster-titles .cluster-title-backing')]
    expect(backings.map((r) => r.getAttribute('fill'))).toEqual(['#f4f2ec', 'rgb(255, 0, 255)'])
    for (const rect of backings) {
      expect(Number(rect.getAttribute('width'))).toBeGreaterThan(32)
      expect(rect.getAttribute('transform')).toBe(rect.nextSibling.getAttribute('transform'))
    }
  })

  it('keeps a transform the cluster group itself carries', () => {
    const svg = render(
      `<g class="root"><g class="clusters"><g transform="translate(10, 20)">${cluster('shifted')}</g></g>${LAYERS}</g>`,
    )

    liftClusterTitles(svg)

    const label = svg.querySelector('.cluster-titles .cluster-label')
    expect(label.parentNode.getAttribute('transform')).toBe('translate(10, 20)')
  })

  it('leaves a diagram without subgraphs untouched', () => {
    const svg = render(`<g class="root"><g class="clusters"></g>${LAYERS}</g>`)
    const before = svg.innerHTML

    liftClusterTitles(svg)

    expect(svg.innerHTML).toBe(before)
  })
})
