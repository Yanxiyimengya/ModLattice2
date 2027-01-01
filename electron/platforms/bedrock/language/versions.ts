import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'jsonc-parser';
import { display } from '../../../i18n';
import { availableModules, implicitServer, resolveModules } from '../compatibility/modules';
import { versionNumber, type Experiments, type Target } from '../compatibility/target';
export { vanillaItems } from '../compatibility/vanilla';

export type Config = { target: string; platform?: string; experiments?: Experiments; beta?: boolean; preview?: boolean };
interface Entry {
  name: string; version: string; game?: string; released?: string; file: string; requires: Record<string,string>;
}
const folder = path.join(__dirname, 'script-api');
const catalog: Entry[] = JSON.parse(readFileSync(path.join(folder, 'catalog.json'), 'utf8'));
export function readType(entry: Entry) {
  return gunzipSync(readFileSync(path.join(folder, entry.file))).toString('utf8').replace(/\r\n/g, '\n');
}
export function dependencies(text: string, config: Config, hasMain=false) {
  const data = parse(text);
  const target = config.target;
  const profile: Target = { version:target,platform:config.platform,experiments:{ ...config.experiments,
    betaApis:config.experiments?.betaApis ?? config.beta } };
  const declared = Array.isArray(data?.dependencies) ? [...data.dependencies] : [];
  const fallback = implicitServer(profile,data,hasMain);
  if (fallback) declared.push(fallback);
  const resolved = resolveModules(profile,declared);
  const { common } = resolved;
  const selected = new Map<string,Entry>();
  for (const [name, spec] of resolved.selected) {
    const match = catalog.find(e => e.name === name && e.version === spec.version && e.game === spec.game);
    if (match) selected.set(name,match);
  }
  const issues = resolved.issues.map(i => ({ ...i,message:display(i.reason,'en-US') }));
  const support = catalog.find(e => e.name === '@minecraft/common' && versionNumber(e.version) === common);
  const vanilla = catalog.find(e => e.name === '@minecraft/vanilla-data' && e.version === target);
  return { selected, support, vanilla, target, issues };
}
export type Selection = ReturnType<typeof dependencies>;

// A project can pin an older server major without pinning the UI. Choose a
// compatible stable UI for reference and Java-only types, never edit the manifest.
export function compatibleUI(config:Config,server:string|undefined){
  if(!server)return;
  const target={version:config.target,experiments:{...config.experiments,betaApis:config.experiments?.betaApis??config.beta}};
  return availableModules(target,'@minecraft/server-ui').find(version=>!version.includes('-')&&
    !resolveModules(target,[{module_name:'@minecraft/server',version:server},
      {module_name:'@minecraft/server-ui',version}]).issues.some(i=>!i.warning));
}

