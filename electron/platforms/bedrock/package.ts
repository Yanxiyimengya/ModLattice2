import { unzipSync } from 'fflate';
import type { PackageRequest } from './compatibility/report';
import { sameFiles, type Files } from './projection';
import { ensure } from './schema';

// The item API only accepts byte-preserving pack members. Its inventory can
// therefore be compared exactly after the ordinary workspace exporter runs.
export function verifyMembers(bytes: Uint8Array, request: PackageRequest, files: Files) {
  const members = unzipSync(bytes);
  const actual = new Map<string, Uint8Array>();
  const output = typeof request === 'string' ? request : request.output;
  if (output === 'behavior' || output === 'resource') {
    const prefix = output === 'behavior' ? 'BP/' : 'RP/';
    for (const [name, content] of Object.entries(members)) actual.set(prefix + name, content);
    sameFiles(new Map([...files].filter(([name]) => name.startsWith(prefix))), actual);
    return;
  }
  ensure(Object.keys(members).length === 2, 'package');
  for (const member of ['BP', 'RP']) {
    const data = members[member + '.mcpack'];
    ensure(data, 'package', member);
    for (const [name, content] of Object.entries(unzipSync(data))) actual.set(member + '/' + name, content);
  }
  sameFiles(files, actual);
}
