import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Lines } from './channel';
import { McpClient, type Pin } from './client';
import { pinReads, serveReadOnly, type ReadPolicy } from './server';
import { check, digest, Fault } from '../node/data';
import type { EffectTool, Identity, Tool } from '../core/protocol';
export interface PeerPolicy extends ReadPolicy {
  readonly pins: readonly Pin[];
}

const pipe = (id: string) => '\\\\.\\pipe\\modlattice-agent-' + id;
const nonce = () => randomBytes(24).toString('hex');

// One disposable ticket per peer, accepted only by this local pipe.
// No subprocess, PATH lookup, HTTP, remote pipe or app-wide MCP configuration.
export class Peer {
  private server?: Server;
  private input?: Socket;
  private output?: Socket;
  private timer?: NodeJS.Timeout;
  private client?: McpClient;
  private release?: () => void;
  tools: EffectTool[] = [];
  id = '';
  private readonly policy: PeerPolicy;
  constructor(private changed: () => void, policy: PeerPolicy) {
    check(policy && policy.allow.length > 0 && policy.allow.length <= 64 &&
      policy.pins.length > 0 && policy.pins.length <= 64, 'denied');
    this.policy = {allow:[...policy.allow], pins:structuredClone(policy.pins), domain:policy.domain};
  }
  get grants() {
    return this.policy.pins.map(pin=>pin.name);
  }
  get offering() {
    return !!this.server || !!this.input;
  }
  close() {
    clearTimeout(this.timer);
    this.server?.close();
    this.server = undefined;
    this.release?.();
    this.release = undefined;
    this.input?.destroy();
    this.input = undefined;
  }
  disconnect() {
    this.client?.close();
    this.client = undefined;
    this.output?.destroy();
    this.output = undefined;
    this.tools = [];
    this.id = '';
  }
  async offer(identity: Identity, tools: Tool[]) {
    check(process.platform === 'win32' && !this.offering, 'denied');
    const reads = pinReads({tools, expose:this.policy.allow},this.policy);
    const id = nonce(),
      secret = nonce();
    const server = createServer((socket) => {
      if (server !== this.server || this.input) return socket.destroy();
      this.input = socket;
      socket.on('error', () => socket.destroy());
      socket.once('close', () => {
        if (this.input === socket) {
          this.close();
          this.changed();
        }
      });
      socket.setTimeout(5000, () => socket.destroy());
      let prefix = Buffer.alloc(0);
      const verify = (chunk: Buffer) => {
        prefix = Buffer.concat([prefix, chunk]);
        if (prefix.length < 49) return;
        socket.off('data', verify);
        if (prefix.length !== 49 || !timingSafeEqual(prefix, Buffer.from(secret + '\n')) || server !== this.server)
          return socket.destroy();
        // Keep accepting and immediately rejecting duplicate connections until
        // the first closes. A busy Windows pipe with no listener can otherwise
        // strand a second client in ConnectNamedPipe before its idle timeout.
        socket.setTimeout(0);
        clearTimeout(this.timer);
        this.release = serveReadOnly(new Lines(socket, socket), {
          identity,
          tools: reads,
          expose: this.policy.allow,
        }, this.policy);
        socket.write('OK\n');
      };
      socket.on('data', verify);
    });
    this.server = server;
    await new Promise<void>((ok, fail) => {
      server.on('error', () => {
        this.close();
        fail(new Fault('denied'));
      });
      server.listen({ path: pipe(id), readableAll: false, writableAll: false }, ok);
    });
    check(this.server === server, 'scope_changed');
    this.timer = setTimeout(() => {
      this.close();
      this.changed();
    }, 120000);
    return 'ml2:' + id + ':' + secret;
  }
  async connect(ticket: string) {
    check(process.platform === 'win32' && !this.output && /^ml2:[a-f0-9]{48}:[a-f0-9]{48}$/.test(ticket), 'denied');
    const [, id, secret] = ticket.split(':');
    const socket = createConnection(pipe(id));
    this.output = socket;
    socket.once('close', () => {
      if (this.output === socket) {
        this.disconnect();
        this.changed();
      }
    });
    try {
      await new Promise<void>((ok, fail) => {
        const expiry = setTimeout(() => {
          socket.destroy();
          fail(new Fault('timeout'));
        }, 5000);
        socket.once('close', () => clearTimeout(expiry));
        const lost = () => fail(new Fault('not_ready'));
        socket.once('close', lost);
        socket.on('error', () => socket.destroy());
        socket.once('connect', () => socket.write(secret + '\n'));
        let reply = '';
        function accept(chunk: Buffer) {
          reply += chunk.toString('utf8');
          if (!'OK\n'.startsWith(reply)) return socket.destroy();
          if (reply === 'OK\n') {
            socket.off('data', accept);
            clearTimeout(expiry);
            socket.off('close', lost);
            ok();
          }
        }
        socket.on('data', accept);
      });
      const client = new McpClient(new Lines(socket, socket), 'peer-' + digest(id).slice(0, 12));
      this.client = client;
      const tools = await client.bind(this.policy.pins, AbortSignal.timeout(5000));
      check(this.output === socket, 'scope_changed');
      this.id = digest(id);
      this.tools = tools;
    } catch (e) {
      if (this.output === socket) this.disconnect();
      throw e;
    }
  }
}
