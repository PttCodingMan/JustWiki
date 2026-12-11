import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { errDetail } from '../../lib/ui'

const key = new PluginKey('jw-image-upload')

const imageFiles = (transfer) => [...(transfer?.files ?? [])].filter((file) => file.type.startsWith('image/'))

const altFor = (file) => file.name.replace(/\.[^.]+$/, '') || 'image'

function uploadingDOM(text) {
  const el = document.createElement('span')
  el.className = 'image-upload-placeholder'
  el.setAttribute('role', 'status')
  el.textContent = text
  return el
}

function failedDOM(text, dismissLabel, onDismiss) {
  const el = document.createElement('span')
  el.className = 'image-upload-error'
  el.setAttribute('role', 'alert')
  el.append(text)
  const close = document.createElement('button')
  close.type = 'button'
  close.setAttribute('aria-label', dismissLabel)
  close.textContent = '×'
  // 讓編輯器的選取留在原處，只處理關閉
  close.addEventListener('mousedown', (e) => e.preventDefault())
  close.addEventListener('click', onDismiss)
  el.append(close)
  return el
}

/**
 * Uploads image files pasted or dropped into the editor. A note sits in the
 * text where the image will go while it uploads, so typing can continue; a
 * failed upload leaves its reason there until it is dismissed.
 *
 * `upload(file)` resolves to the image URL. `labels` are
 * `{ uploading(name), failed(name, reason), dismiss }`.
 */
export function imageUpload({ upload, labels }) {
  return $prose(() => {
    let view = null

    const notePos = (id) => key.getState(view.state).find(undefined, undefined, (spec) => spec.id === id)[0]?.from ?? null
    const removeNote = (id) => view?.dispatch(view.state.tr.setMeta(key, { remove: id }))

    // 上傳同時進行，但落定要照檔案順序：等 `earlier`（前一個檔案）落定後才處理這一個
    function start(file, pos, earlier) {
      const id = {}
      view.dispatch(view.state.tr.setMeta(key, { add: { id, pos, dom: uploadingDOM(labels.uploading(file.name)) } }))
      const uploaded = upload(file).then((src) => ({ src }), (err) => ({ err }))
      return Promise.all([uploaded, earlier]).then(([{ src, err }]) => {
        const at = view && notePos(id)
        if (at == null) return
        if (err) {
          const dom = failedDOM(labels.failed(file.name, errDetail(err, '')), labels.dismiss, () => removeNote(id))
          view.dispatch(view.state.tr.setMeta(key, { remove: id, add: { id, pos: at, dom } }))
          return
        }
        const image = view.state.schema.nodes.image.create({ src, alt: altFor(file) })
        view.dispatch(view.state.tr.insert(at, image).setMeta(key, { remove: id }))
      })
    }

    function startAll(files, pos) {
      files.reduce((earlier, file) => start(file, pos, earlier), Promise.resolve())
    }

    return new Plugin({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, notes) {
          let next = notes.map(tr.mapping, tr.doc)
          const change = tr.getMeta(key)
          if (change?.remove) next = next.remove(next.find(undefined, undefined, (spec) => spec.id === change.remove))
          if (change?.add) {
            const { id, pos, dom } = change.add
            next = next.add(tr.doc, [Decoration.widget(pos, dom, { id, side: 1, ignoreSelection: true, stopEvent: () => true })])
          }
          return next
        },
      },
      props: {
        decorations: (state) => key.getState(state),
        handlePaste(editorView, event) {
          // 從試算表或文書軟體複製時，剪貼簿除了文字還附一張內容的截圖；有文字就當文字貼
          if (event.clipboardData?.getData('text/plain')) return false
          const files = imageFiles(event.clipboardData)
          if (!files.length) return false
          event.preventDefault()
          if (!editorView.state.selection.empty) editorView.dispatch(editorView.state.tr.deleteSelection())
          startAll(files, editorView.state.selection.from)
          return true
        },
        handleDrop(editorView, event) {
          // 在編輯器裡拖動圖片時，Chrome 會把那張圖也當成檔案放進拖曳資料；
          // 拖曳從編輯器內開始就交給 ProseMirror 搬移，不要當成新圖片上傳
          if (editorView.dragging) return false
          const files = imageFiles(event.dataTransfer)
          if (!files.length) return false
          event.preventDefault()
          const dropped = editorView.posAtCoords({ left: event.clientX, top: event.clientY })
          startAll(files, dropped?.pos ?? editorView.state.selection.from)
          return true
        },
      },
      view(editorView) {
        view = editorView
        return {
          update(v) { view = v },
          destroy() { view = null },
        }
      },
    })
  })
}
