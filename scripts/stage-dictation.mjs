// Never fetch or package speech binaries, including on incremental builds
// over the legacy bundled version. Only attribution travels with the editor.
import { cp, realpath, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const source = fileURLToPath(new URL('../vendor/dictation', import.meta.url));
const speech = fileURLToPath(new URL('../dist-electron/agent/speech', import.meta.url));
if (await realpath(speech) !== speech) throw Error('Unexpected speech build folder');
await rm(join(speech, 'resources'), { recursive: true, force: true });
for (const name of ['NOTICE.md', 'notices'])
  await cp(join(source, name), join(speech, name), { recursive: true,
    filter: path => !/\.(?:gz|onnx|dll|node|tgz)$/i.test(path) });
