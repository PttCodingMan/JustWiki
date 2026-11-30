import DrawioModal from '../DrawioModal'
import MediaPickerModal from './MediaPickerModal'

/** Page title field; Tab (without Shift) moves focus into the editor. */
export function TitleInput({ editorRef, className, ...props }) {
  return (
    <input
      type="text"
      onKeyDown={(e) => {
        if (e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault()
          editorRef.current?.focus()
        }
      }}
      className={`title-field font-display text-[2.4rem] sm:text-[3.2rem] leading-[1.05] tracking-[-0.025em] text-text placeholder:text-text-tertiary/70 ${className}`}
      {...props}
    />
  )
}

/** The draw.io and media-library modals an editor page opens. */
export function EditorModals({ drawio, mediaPicker }) {
  return (
    <>
      <DrawioModal open={drawio.open} xml={drawio.xml} onSave={drawio.onSave} onClose={drawio.onClose} />
      <MediaPickerModal open={mediaPicker.open} onClose={mediaPicker.onClose} onInsert={mediaPicker.onInsert} />
    </>
  )
}
