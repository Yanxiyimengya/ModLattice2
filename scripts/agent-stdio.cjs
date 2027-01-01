// Optional local bridge for an existing MCP client. Run explicitly with
// node scripts/agent-stdio.cjs X:\path\to\one-time.mlpeer
// stdin is untouched until the editor accepts the short-lived ticket.
const fs = require('node:fs');
const net = require('node:net');
function bridge(file, input, output) {
  if (process.platform !== 'win32' || !file || !/^[A-Za-z]:\\.*\.mlpeer$/i.test(file)) throw Error('invalid_ticket');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size !== 101 || stat.nlink !== 1) throw Error('invalid_ticket');
  const ticket = fs.readFileSync(file, 'ascii');
  if (!/^ml2:[a-f0-9]{48}:[a-f0-9]{48}$/.test(ticket)) throw Error('invalid_ticket');
  const [, id, secret] = ticket.split(':');
  const socket = net.createConnection('\\\\.\\pipe\\modlattice-agent-' + id);
  socket.setTimeout(5000, () => socket.destroy());
  socket.once('connect', () => socket.write(secret + '\n'));
  let reply = '';
  function accept(chunk) {
    reply += chunk.toString('utf8');
    if (!'OK\n'.startsWith(reply)) return socket.destroy();
    if (reply === 'OK\n') {
      socket.setTimeout(0);
      socket.off('data', accept);
      input.pipe(socket).pipe(output);
    }
  }
  socket.on('data', accept);
  socket.on('error', () => socket.destroy());
  socket.on('close', () => {
    input.unpipe(socket);
    input.pause();
  });
  return socket;
}
module.exports = bridge;
if (require.main === module) {
  try {
    bridge(process.argv[2], process.stdin, process.stdout).on('close', () => process.stdin.destroy());
  } catch {
    console.error('A fresh local ModLattice connection file is required.');
    process.exitCode = 1;
  }
}
