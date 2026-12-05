import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { CloseIcon, FileIcon, FolderIcon, GripIcon } from '../components/icons.tsx'
import {
  fileRow,
  moveFolder,
  movePiece,
  type Layout,
  type PieceId,
  type PiecePlace,
  type RowKey,
} from '../naming/naming.ts'

interface LayoutBuilderProps {
  layout: Layout
  labels: Record<PieceId, string>
  /** The pieces that make sense here. */
  offered: PieceId[]
  /** Each piece's value for the first file, shown beside "+ Add". */
  examples: Record<PieceId, string> | null
  onRows: (rows: Pick<Layout, 'folders' | 'file'>) => void
  /** The row whose "+ Add" is open. */
  open: RowKey | null
  onOpen: (row: RowKey | null) => void
}

/** Where a dragged piece or folder would land. */
type Aim = { kind: 'piece'; row: RowKey; index: number } | { kind: 'folder'; to: number }

interface Drag {
  kind: 'piece' | 'folder'
  from: PiecePlace | number
  el: HTMLElement
  x0: number
  y0: number
  dx: number
  dy: number
  started: boolean
  ghost: HTMLElement | null
}

const keyText = (row: RowKey) => String(row)
const rowKey = (text: string): RowKey => (text === 'file' ? 'file' : Number(text))

/**
 * The folder and file name rows of step 3. Pieces are dragged by their handle
 * within a row or to another row, and folders by their grip; the arrow keys do
 * the same. Pointer events, so a mouse, a finger and a pen all work.
 */
export function LayoutBuilder({ layout, labels, offered, examples, onRows, open, onOpen }: LayoutBuilderProps) {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const justDragged = useRef(false)
  const [aim, setAim] = useState<Aim | null>(null)
  const [dragging, setDragging] = useState<{ kind: 'piece'; from: PiecePlace } | { kind: 'folder'; from: number } | null>(null)
  const [flash, setFlash] = useState<{ row: RowKey; n: number } | null>(null)
  /** What to focus once the moved rows have rendered. */
  const focusAfter = useRef<string | null>(null)

  const rows: { key: RowKey; pieces: PieceId[] }[] = [
    ...layout.folders.map((pieces, i) => ({ key: i as RowKey, pieces })),
    { key: 'file' as const, pieces: layout.file },
  ]

  useLayoutEffect(() => {
    if (!focusAfter.current) return
    box.current?.querySelector<HTMLElement>(focusAfter.current)?.focus()
    focusAfter.current = null
  })

  function landed(row: RowKey, focus: string) {
    focusAfter.current = focus
    setFlash((f) => ({ row, n: (f?.n ?? 0) + 1 }))
  }

  function putPiece(from: PiecePlace, to: PiecePlace) {
    const moved = movePiece(layout, from, to)
    if (!moved) return
    onRows({ folders: moved.folders, file: moved.file })
    landed(moved.at.row, `[data-piece-key="${keyText(moved.at.row)}:${moved.at.index}"]`)
  }

  function putFolder(from: number, to: number) {
    const moved = moveFolder(layout.folders, from, to)
    onRows({ folders: moved.folders, file: layout.file })
    landed(moved.at, `[data-row-grip="${moved.at}"]`)
  }

  // --- dragging ---
  function aimPiece(x: number, y: number, from: PiecePlace) {
    const under = document.elementFromPoint(x, y)
    const target =
      under?.closest<HTMLElement>('[data-drop-row]') ?? under?.closest('.level')?.querySelector<HTMLElement>('[data-drop-row]')
    if (!target || !box.current?.contains(target)) {
      setAim(null)
      return
    }
    const row = rowKey(target.dataset.dropRow as string)
    const pieces = [...target.querySelectorAll<HTMLElement>(':scope > .piece:not(.drag-source)')]
    let index = (row === 'file' ? layout.file : layout.folders[row]).length
    for (const piece of pieces) {
      const r = piece.getBoundingClientRect()
      if (y < r.top || (y <= r.bottom && x < r.left + r.width / 2)) {
        index = Number(piece.dataset.piece?.split(':')[1])
        break
      }
    }
    const id = (from.row === 'file' ? layout.file : layout.folders[from.row])[from.index]
    const into = row === 'file' ? layout.file : layout.folders[row]
    const allowed = row === from.row || !into.includes(id)
    setAim((now) =>
      !allowed ? null : now?.kind === 'piece' && now.row === row && now.index === index ? now : { kind: 'piece', row, index },
    )
  }

  function aimFolder(y: number) {
    const levels = [...(box.current?.querySelectorAll<HTMLElement>('.level[data-row]') ?? [])].filter((el) => el.dataset.row !== 'file')
    let to = levels.length
    for (const [i, el] of levels.entries()) {
      const r = el.getBoundingClientRect()
      if (y < r.top + r.height / 2) {
        to = i
        break
      }
    }
    setAim((now) => (now?.kind === 'folder' && now.to === to ? now : { kind: 'folder', to }))
  }

  function onPointerDown(event: PointerEvent<HTMLElement>, kind: 'piece' | 'folder', from: PiecePlace | number) {
    if (event.button !== 0) return
    const el = (kind === 'piece' ? event.currentTarget.closest('.piece') : event.currentTarget.closest('.level')) as HTMLElement | null
    if (!el) return
    const r = el.getBoundingClientRect()
    drag.current = {
      kind,
      from,
      el,
      x0: event.clientX,
      y0: event.clientY,
      dx: event.clientX - r.left,
      dy: event.clientY - r.top,
      started: false,
      ghost: null,
    }
  }

  // The move and the end are followed on the whole page, since the pointer leaves the handle.
  const aimRef = useRef(aim)
  aimRef.current = aim
  const finish = useRef<(apply: boolean) => void>(() => {})
  finish.current = (apply: boolean) => {
    const d = drag.current
    drag.current = null
    if (!d || !d.started) return
    justDragged.current = true
    setTimeout(() => (justDragged.current = false))
    d.ghost?.remove()
    document.body.classList.remove('is-dragging')
    const target = aimRef.current
    setAim(null)
    setDragging(null)
    if (!apply || !target) return
    if (d.kind === 'piece' && target.kind === 'piece') putPiece(d.from as PiecePlace, { row: target.row, index: target.index })
    if (d.kind === 'folder' && target.kind === 'folder') putFolder(d.from as number, target.to)
  }
  const move = useRef<(x: number, y: number) => void>(() => {})
  move.current = (x: number, y: number) => {
    const d = drag.current
    if (!d) return
    if (!d.started) {
      if (Math.hypot(x - d.x0, y - d.y0) < 6) return
      d.started = true
      const ghost = d.el.cloneNode(true) as HTMLElement
      ghost.classList.add('drag-ghost')
      ghost.style.width = `${d.el.offsetWidth}px`
      ghost.style.margin = '0'
      ghost.removeAttribute('data-row')
      ghost.querySelectorAll('[data-drop-row],[data-piece],[data-row-grip],[data-piece-key]').forEach((n) => {
        n.removeAttribute('data-drop-row')
        n.removeAttribute('data-piece')
        n.removeAttribute('data-row-grip')
        n.removeAttribute('data-piece-key')
      })
      ghost.removeAttribute('data-piece')
      document.body.append(ghost)
      d.ghost = ghost
      document.body.classList.add('is-dragging')
      setDragging(d.kind === 'piece' ? { kind: 'piece', from: d.from as PiecePlace } : { kind: 'folder', from: d.from as number })
    }
    if (d.ghost) {
      d.ghost.style.left = `${x - d.dx}px`
      d.ghost.style.top = `${y - d.dy}px`
    }
    if (d.kind === 'piece') aimPiece(x, y, d.from as PiecePlace)
    else aimFolder(y)
  }

  useEffect(() => {
    const onMove = (e: globalThis.PointerEvent) => {
      if (!drag.current) return
      if (drag.current.started) e.preventDefault()
      move.current(e.clientX, e.clientY)
    }
    const onUp = () => finish.current(true)
    const onCancel = () => finish.current(false)
    // A click that ends a drag is not also a click.
    const onClick = (e: MouseEvent) => {
      if (!justDragged.current) return
      e.stopPropagation()
      e.preventDefault()
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') finish.current(false)
    }
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('keydown', onKey)
      drag.current?.ghost?.remove()
      document.body.classList.remove('is-dragging')
    }
  }, [])

  // --- the arrow keys: left and right within a row, up and down to the row above or below ---
  function pieceKey(event: KeyboardEvent, from: PiecePlace) {
    const order: RowKey[] = [...layout.folders.map((_, i) => i), 'file']
    const length = (from.row === 'file' ? layout.file : layout.folders[from.row]).length
    let to: PiecePlace | null = null
    if (event.key === 'ArrowLeft') to = from.index > 0 ? { row: from.row, index: from.index - 1 } : null
    else if (event.key === 'ArrowRight') to = from.index < length - 1 ? { row: from.row, index: from.index + 2 } : null
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const next = order[order.indexOf(from.row) + (event.key === 'ArrowUp' ? -1 : 1)]
      if (next !== undefined) {
        const into = next === 'file' ? layout.file : layout.folders[next]
        to = { row: next, index: Math.min(from.index, into.length) }
      }
    } else return
    event.preventDefault()
    if (to) putPiece(from, to)
  }

  function folderKey(event: KeyboardEvent, from: number) {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const to = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? from - 1 : from + 2
    if (to < 0 || to > layout.folders.length) return
    putFolder(from, to)
  }

  function putRow(key: RowKey, pieces: PieceId[]) {
    if (key === 'file') onRows({ folders: layout.folders, file: pieces })
    else onRows({ folders: layout.folders.map((row, i) => (i === key ? pieces : row)), file: layout.file })
  }

  const rowMark = <div className="drop-mark-row" aria-hidden="true" />

  return (
    <div className="levels" ref={box}>
      {rows.map(({ key, pieces }, position) => {
        const isFile = key === 'file'
        const name = isFile ? 'File name' : `Folder ${key + 1}`
        const isOpen = open === key
        const fallback = fileRow({ ...layout, file: [] })
        const aimHere = aim?.kind === 'piece' && aim.row === key
        const flashing = flash?.row === key
        const isSource = dragging?.kind === 'folder' && dragging.from === key
        const levelClass = ['level', isOpen && 'level-open', isSource && 'drag-source', flashing && 'level-flash'].filter(Boolean).join(' ')
        return (
          <Fragment key={String(key)}>
            {aim?.kind === 'folder' && aim.to === position && rowMark}
            <div
              key={flashing ? `flash-${flash?.n}` : 'level'}
              className={levelClass}
              data-row={keyText(key)}
              style={{ marginLeft: `${Math.min(position, 4) * 14}px` }}
            >
              <div className="level-row">
                {isFile ? (
                  <span className="row-grip row-grip-fixed" aria-hidden="true" />
                ) : (
                  <button
                    type="button"
                    className="row-grip"
                    data-row-grip={key}
                    aria-label={`Move ${name}. Drag it, or press the up and down arrow keys`}
                    title="Drag to move this folder"
                    onPointerDown={(e) => onPointerDown(e, 'folder', key)}
                    onKeyDown={(e) => folderKey(e, key)}
                  >
                    <GripIcon />
                  </button>
                )}
                <span className="level-name">
                  {isFile ? <FileIcon size={16} /> : <FolderIcon size={16} />}
                  {name}
                </span>
                <div className={aimHere ? 'level-pieces drop-here' : 'level-pieces'} data-drop-row={keyText(key)}>
                  {pieces.map((id, n) => {
                    const from = { row: key, index: n }
                    const source = dragging?.kind === 'piece' && dragging.from.row === key && dragging.from.index === n
                    return (
                      <Fragment key={`${id}-${n}`}>
                        {aimHere && aim.index === n && <span className="drop-mark" aria-hidden="true" />}
                        <span className={source ? 'piece drag-source' : 'piece'} data-piece={`${keyText(key)}:${n}`}>
                          <button
                            type="button"
                            className="piece-handle"
                            data-piece-key={`${keyText(key)}:${n}`}
                            aria-label={`${labels[id]} in ${name}. Drag it, or press the arrow keys to move it`}
                            title="Drag to move"
                            onPointerDown={(e) => onPointerDown(e, 'piece', from)}
                            onKeyDown={(e) => pieceKey(e, from)}
                          >
                            <GripIcon />
                            {labels[id]}
                          </button>
                          <button
                            type="button"
                            className="piece-x"
                            aria-label={`Remove ${labels[id]} from ${name}`}
                            title="Remove"
                            onClick={() => putRow(key, pieces.filter((_, m) => m !== n))}
                          >
                            <CloseIcon size={14} />
                          </button>
                        </span>
                      </Fragment>
                    )
                  })}
                  {aimHere && aim.index >= pieces.length && <span className="drop-mark" aria-hidden="true" />}
                  {pieces.length === 0 && (
                    <span className="level-empty">
                      {isFile
                        ? `Nothing here, so ${fallback.map((id) => labels[id]).join(' and ')} will be used. Drag a piece here or add one.`
                        : 'Empty, so this folder is skipped. Drag a piece here or add one.'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="piece-add"
                    aria-expanded={isOpen}
                    aria-label={isOpen ? `Done adding to ${name}` : `Add to ${name}`}
                    onClick={() => onOpen(isOpen ? null : key)}
                  >
                    {isOpen ? 'Done' : '+ Add'}
                  </button>
                </div>
                {!isFile && (
                  <div className="level-tools">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove folder ${key + 1}`}
                      title="Remove this folder"
                      onClick={() => {
                        onOpen(null)
                        onRows({ folders: layout.folders.filter((_, i) => i !== key), file: layout.file })
                      }}
                    >
                      <CloseIcon size={16} />
                    </button>
                  </div>
                )}
              </div>
              {isOpen && (
                <div className="piece-options" role="group" aria-label={`Pieces to add to ${name}`}>
                  {offered
                    .filter((id) => !pieces.includes(id))
                    .map((id) => (
                      <button key={id} type="button" className="piece-option" onClick={() => putRow(key, [...pieces, id])}>
                        + {labels[id]}
                        {examples?.[id] && <span className="piece-example">{examples[id]}</span>}
                      </button>
                    ))}
                </div>
              )}
            </div>
          </Fragment>
        )
      })}
      <button
        type="button"
        className="text-button"
        onClick={() => {
          onRows({ folders: [...layout.folders, []], file: layout.file })
          onOpen(layout.folders.length)
        }}
      >
        + Add a folder
      </button>
    </div>
  )
}
