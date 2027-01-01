import { homedir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { parseArgs } from 'node:util';
import { ProjectConnection } from '../composition/connection';
import { platforms } from '../composition';
import { ProjectError } from '../kernel';
import { visible } from './tools';

export function options(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, strict: true, allowPositionals: true, options: {
    project: { type:'string' }, 'data-dir':{type:'string'}, 'allow-write':{type:'string',multiple:true},
    'allow-runtime':{type:'boolean'}, output:{type:'string'}, input:{type:'string'}, path:{type:'string'},
    expected:{type:'string'}, 'text-file':{type:'string'}, profile:{type:'string'}, from:{type:'string'},
    kind:{type:'string'}, namespace:{type:'string'}, version:{type:'string'}, member:{type:'string'},
    help:{type:'boolean'},
  } });
  if (positionals.length > 1) throw new ProjectError('arguments');
  return { ...values, action: positionals[0] };
}
type Options = ReturnType<typeof options>;


export async function connect(args: Options, remote: boolean) {
  if (!args.project || remote && (args.action || args.from || args['allow-runtime'])) throw new ProjectError('arguments');
  const root = resolve(args.project);
  const template=platforms.require().template?.(args.kind);
  if (!template || args.action === 'import' && !args.from || args.from && args.action !== 'import')
    throw new ProjectError('arguments');
  const create = args.action === 'create' || args.action === 'import';
  const writes = [...args['allow-write'] ?? []];
  if (!remote && args.action === 'save' && args.path) writes.push(args.path);
  return ProjectConnection.open({
    root, data: resolve(args['data-dir'] ?? join(homedir(),'.modlattice2-headless')),
    from: args.from, member: args.member === undefined ? undefined : Number(args.member),
    create: create ? {...template,name:basename(root),version:args.version??template.version,
      namespace:args.namespace??template.namespace} : undefined,
    grants: { visible, writes, output: args.output ? resolve(args.output) : undefined,
      runtime: !remote && !!args['allow-runtime'] },
  });
}
