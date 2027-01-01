/** The history UI shares these pure host rules with the Node history store.
 * Keys are for display and grouping. Access checks still use exact issued paths. */
export type PathStyle = 'windows' | 'posix';

export function recentId(folder: string, style: PathStyle) {
  const windows = style === 'windows';
  const value = windows ? folder.replaceAll('/', '\\').toLowerCase() : folder;
  const separator = windows ? '\\' : '/';
  const root = windows && /^[a-z]:\\/.test(value) ? 3 : 1;
  let end = value.length;
  while (end > root && value[end - 1] === separator) end--;
  return value.slice(0, end);
}
