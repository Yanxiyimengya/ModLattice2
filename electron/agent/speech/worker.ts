// A fixed private child is the only process that loads the native binding.
import { openRecognizer, type Recognizer } from './native';
import { isEngine } from './runtime-pins';

type Command =
  | { id: number; cmd: 'begin' | 'end' | 'cancel' | 'shutdown' }
  | { id: number; cmd: 'feed'; pcm: Float32Array };

let recognizer: Recognizer | undefined;
let id = 0;
let timer: NodeJS.Timeout | undefined;
let next = 0;

function clear() {
  clearTimeout(timer);
  timer = undefined;
  next = 0;
}
function stop() {
  clear();
  recognizer?.cancel();
  if (process.connected) process.disconnect();
}
function reply(value: object) {
  if (process.connected)
    process.send?.(value, undefined, undefined, (err) => {
      if (err) stop();
    });
}
function fail() {
  clear();
  recognizer?.cancel();
  reply({ failed: true });
}

// Keep at most one outstanding preview. New audio supersedes older preview
// requests while the decoder is busy. No periodic work in silence.
function schedule(local: Recognizer) {
  if (timer || !local.pending) return;
  timer = setTimeout(
    () => {
      timer = undefined;
      const start = performance.now();
      try {
        const partial = local.preview();
        if (partial) reply({ id, partial });
        const end = performance.now();
        // Leave more time for editing on busy machines. Only throttle
        // speculative work. The final pass never waits for this timer.
        const cost = end - start;
        next = end + Math.max(360, cost, Math.min(1250, 1.7 * cost));
      } catch {
        fail();
      }
    },
    Math.max(24, next - performance.now())
  );
}
function accept(local: Recognizer, m: Command) {
  if (!Number.isSafeInteger(m.id)) throw Error('invalid_command');
  if (m.cmd === 'begin' && m.id > id) {
    id = m.id;
    local.begin();
  } else if (m.id === id && m.cmd === 'feed') {
    try {
      local.feed(m.pcm);
      schedule(local);
    } finally {
      m.pcm.fill(0);
    }
  } else if (m.id === id && m.cmd === 'end') {
    clear();
    reply({ id, text: local.finish() });
  } else if (m.id === id && m.cmd === 'cancel') {
    clear();
    local.cancel();
  } else throw Error('invalid_command');
}
if (process.send) {
  // Loading overlaps the first, explicitly authorized capture. Early packets
  // retain IPC order and remain subject to the host's single-utterance limit.
  const [root, engine] = process.argv.slice(2);
  if (!isEngine(engine)) throw Error('invalid_engine');
  const ready = openRecognizer({ root, engine });
  let closed = false;
  void ready.then((local) => {
    recognizer = local;
    if (!closed) reply({ ready: true });
  }, fail);
  process.on('disconnect', () => {
    closed = true;
    clear();
    recognizer?.cancel();
  });
  process.on('message', (m: Command) => {
    if (m.cmd === 'shutdown') {
      closed = true;
      stop();
      return;
    }
    void ready
      .then(
        (local) => {
          if (!closed) accept(local, m);
        },
        () => {}
      )
      .catch(fail);
  });
}
