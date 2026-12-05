import { FileIcon, FolderIcon } from '../components/icons.tsx'
import type { TreeLine } from '../naming/naming.ts'

interface FolderTreeProps {
  lines: TreeLine[]
  label: string
  /** Mark names that differ from the ones the link gave. */
  markChanges?: boolean
  more?: string | null
}

/** A folder tree: the save folder, then folders and files indented under it. */
export function FolderTree({ lines, label, markChanges = false, more }: FolderTreeProps) {
  return (
    <div className="tree" role="group" aria-label={label}>
      {lines.map((line, i) => {
        const changed = markChanges && line.changed
        const classes = ['tree-line', line.isFile ? 'tree-file' : 'tree-folder', i === 0 ? 'tree-root' : '', changed ? 'tree-changed' : '']
        return (
          <div key={i} className={classes.filter(Boolean).join(' ')} style={{ paddingLeft: `${line.depth * 18}px` }}>
            {line.isFile ? <FileIcon size={16} /> : <FolderIcon size={16} />}
            <span>
              {line.text}
              {changed && <span className="visually-hidden"> (changed)</span>}
            </span>
          </div>
        )
      })}
      {more && <div className="tree-more">{more}</div>}
    </div>
  )
}
