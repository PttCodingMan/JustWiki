import { describe, it, expect, afterEach } from 'vitest'
import { gfm } from '@milkdown/kit/preset/gfm'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { taskCheckboxes } from './taskList'

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editorWith(markdown) {
  env = await makeEditor(markdown, [gfm, taskCheckboxes].flat())
  return env
}

const boxes = (view) => [...view.dom.querySelectorAll('li input[type="checkbox"]')]

describe('task list checkboxes', () => {
  it('draws the checkbox the page shows in front of each task', async () => {
    const { view } = await editorWith('- [x] done\n- [ ] todo')
    expect(boxes(view).map((b) => b.checked)).toEqual([true, false])
  })

  it('draws nothing for an ordinary list item', async () => {
    const { view } = await editorWith('- plain item')
    expect(boxes(view)).toHaveLength(0)
  })

  it('ticks the task when its box is clicked, and saves it', async () => {
    const { view, serialize } = await editorWith('- [ ] todo')
    const box = view.dom.querySelector('.task-checkbox')
    box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(boxes(view)[0].checked).toBe(true)
    expect(serialize().trim()).toMatch(/^[-*] \[x\] todo$/)
  })

  it('does not change the markdown it is only drawing', async () => {
    const { serialize } = await editorWith('- [x] done\n- [ ] todo')
    expect(serialize().trim().replace(/^\*/gm, '-')).toBe('- [x] done\n- [ ] todo')
  })
})
