import { resolve } from 'node:path';
import { check, record, type Dict } from '../agent/core/data';
import type { ProjectConnection } from '../application/capabilities';
import { readBytes } from '../hosts/node/files';
import { nodeHost } from '../hosts/node/host';
import { receive, requestId, send } from './channel';
import { options, connect } from './options';
import { operations, problem } from './tools';

const help = [
  'ModLattice CLI  <command> --project <path> [--data-dir <host directory>]',
  'create [--kind addon|behavior|resource|world] [--version <version>] [--namespace <namespace>]',
  'import --from <raw directory or archive> [--member <index>]',
  'status | list | read --path <logical path> | references --path <logical path>',
  'build | rebuild | validate | export --output <new archive>  [--profile <id>, e.g. java-fabric]',
  'save --path <logical path> --expected <sha256> --text-file <utf8 file>',
  'runtime --allow-runtime [--profile <id>] --input <runtime_control JSON>',
  'session [--allow-write <logical path>]... [--allow-runtime] [--output <new archive>]',
  'Session stdin accepts one JSON object per line with id, method and optional arguments.',
  'Use method "tools/list" to discover available operations and their schemas.',
].join('\n');

async function session(connection: ProjectConnection) {
  const tools = operations(connection,false);
  const pending = new Set<string | number>();
  let queue = Promise.resolve();
  const invalid = () => send({ id:null, ok:false, error:'bad_args' });
  await receive(async packet => {
    const { id, method, arguments: input = {} } = packet;
    if (!requestId(id) || pending.has(id) || typeof method !== 'string' ||
        Object.keys(packet).some(key => !['id','method','arguments'].includes(key))) return invalid();
    pending.add(id);
    const execute = async () => {
      try {
        check(typeof method === 'string', 'bad_args');
        const value = method === 'tools/list' ? { tools: tools.list() } : await tools.call(method,input);
        await send({ id,ok:true,value }, 8 * 1024 * 1024 + 1024);
      } catch (error) { await send({ id,ok:false,error:problem(error) }); }
      finally { pending.delete(id); }
    };
    // Calls controlling a running deployment must not queue behind that deployment.
    if (method === 'runtime_control' || method === 'project_events') return execute();
    queue = queue.then(execute);
    return queue;
  },invalid);
}

async function execute(args: ReturnType<typeof options>, connection: ProjectConnection) {
  const tools = operations(connection,false);
  const input = args.input ? record(args.input) : {};
  if(args.profile&&['validate','export'].includes(args.action)&&/^java-(fabric|forge|neoforge)$/.test(args.profile)){
    check(!input.target,'bad_args');
    input.target=args.profile.slice(5);
  } else if (args.profile && args.action === 'runtime') {
    check(input.action !== 'profile','bad_args');
    await connection.selectRuntime(args.profile);
  } else if (args.profile) await connection.select(args.profile);
  const invoke = (name: string, parameters: Dict = input) => tools.call(name,parameters);
  switch (args.action) {
    case 'create': case 'import': case 'status': return invoke('project_status');
    case 'list': return invoke('resource_list');
    case 'read': case 'references':
      check(args.path, 'bad_args');
      return invoke(args.action === 'read' ? 'document_read' : 'resource_references', { path:args.path });
    case 'build': case 'rebuild': return invoke('project_build', {fresh:args.action === 'rebuild'});
    case 'validate': {
      const report = await invoke('project_validate');
      if (report.errors) process.exitCode = 2;
      return report;
    }
    case 'export': return invoke('project_export');
    case 'runtime': return invoke('runtime_control');
    case 'save': {
      const file = args['text-file'];
      check(file && args.expected && args.path, 'bad_args');
      const content = nodeHost.decode(await readBytes(resolve(file), 4 * 1024 * 1024));
      const review = await connection.review(args.path,args.expected,content);
      return connection.commit(review.token);
    }
    default: check(false, 'bad_args');
  }
}

export async function cli(argv: string[]) {
  const args = options(argv);
  if (args.help || !args.action) return void process.stdout.write(help + '\n');
  const connection = await connect(args,false);
  try {
    if (args.action === 'session') await session(connection);
    else await send({ok:true,value:await execute(args,connection)}, 8 * 1024 * 1024 + 1024);
  } finally { await connection.close(); }
}

if (require.main === module) void cli(process.argv.slice(2)).catch(error => {
  process.exitCode = 1;
  process.stdout.write(JSON.stringify({ok:false,error:problem(error)}) + '\n');
});
