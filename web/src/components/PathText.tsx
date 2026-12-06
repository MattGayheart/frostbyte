import { Fragment } from 'react'

/** Text with a folder path in it, which wraps after a folder rather than in the middle of a folder's name. */
export function PathText({ text }: { text: string }) {
  return text.split(/(?<=[\\/])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ))
}
