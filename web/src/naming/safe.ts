// Safe names for Windows, used for every folder and file name FrostByte makes.

const MAX_NAME = 180

/**
 * A file or folder name Windows accepts. Characters it does not allow are
 * dropped, as the feature list says, and so are leading and trailing spaces and
 * trailing full stops. Tags keep the original characters.
 */
export function safeName(text: string): string {
  let name = text
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
  if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME).replace(/[. ]+$/, '')
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(name)) name = `${name} (video)`
  return name || 'Untitled'
}
