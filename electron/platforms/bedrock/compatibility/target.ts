import { EditorError, msg, type Message } from '../../../i18n';
import releases from './releases.json';

export const experimentNames = {
  voxelShapes:'Experimental Voxel Shape Features',
  customBiomes: 'Custom Biomes', dataDrivenJigsaw: 'Data-Driven Jigsaw Structures',
  aimAssist: 'Aim Assist', thirdPersonPresets: 'Creator Cameras: New Third Person Presets',
  creatorCameras: 'Experimental Creator Camera Features',
  betaApis: 'Beta APIs', upcomingCreatorFeatures: 'Upcoming Creator Features',
  holidayCreatorFeatures: 'Holiday Creator Features',
  update121: 'Update 1.21', drop2: 'Drop 2 2025', drop3: 'Drop 3 2025',
  bundles:'Bundles',drop2026_2:'Drop 2 of 2026',drop2026_3:'Drop 3 of 2026',drop2026_4:'Drop 4 of 2026',
} as const;
export type Experiment = keyof typeof experimentNames;
export type Experiments = Partial<Record<Experiment, boolean>>;
export interface Target {
  platform?: string;
  version: string;
  experiments?: Experiments;
}
export type TargetLike = Target | string;
export type Context = Target & { format?: string };
export function context(input: TargetLike, format?: string): Context {
  const target = typeof input === 'string' ? { version: input } : input;
  return { version:target.version, platform:target.platform ?? 'bedrock', experiments:target.experiments, format };
}
export const versionNumber = (value: unknown) => typeof value === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
  ? value.split('.').reduce((v, part) => v * 1000 + Number(part), 0) : 0;
export const versions = Object.keys(releases).sort((a,b) => versionNumber(b) - versionNumber(a));
export const release = (version: string) => Object.hasOwn(releases,version) ? releases[version as keyof typeof releases] : undefined;

// The Copper Age shipped as game/SDK 1.21.111 with content version 1.21.110.
// Only an explicit release entry can supply a different native version.
export function contentVersion(input:TargetLike):string {
  const {version}=context(input);
  const profile=release(version);
  return profile && 'base' in profile && typeof profile.base==='string'?profile.base:version;
}
export function sameSampleVersion(tag:string,reported:string) {
  return /^v\d+\.\d+\.\d+\.\d+$/.test(tag) && /^\d+\.\d+\.\d+\.\d+$/.test(reported) &&
    tag.slice(1).split('.').map(Number).join('.')===reported.split('.').map(Number).join('.');
}
// No nearest-version fallback. The default adapter is only for legacy projects without a platform key.
export function targetContext(input: TargetLike) {
  const target = context(input);
  const profile = target.platform === 'bedrock' && release(target.version);
  return { ...target, known: !!profile, server: profile ? profile.server : undefined,
    itemFormat: profile ? contentVersion(target) : undefined };
}
export function experimentsFor(version: string) {
  const entry = release(version);
  if (!entry) return [];
  const n=versionNumber(version);
  return ['betaApis', 'upcomingCreatorFeatures', ...('holiday' in entry ? ['holidayCreatorFeatures'] : []),
    ...(n>=versionNumber('1.26.10')?['voxelShapes']:[]),
    ...('drop' in entry ? [entry.drop] : []), ...(n<versionNumber('1.21.110') ? ['customBiomes'] : []),
    ...(n>=versionNumber('1.21.50') && n<versionNumber('1.21.120') ? ['dataDrivenJigsaw'] : []),
    ...(n>=versionNumber('1.21.50') && n<versionNumber('1.21.70')?['aimAssist','thirdPersonPresets']:[]),
    ...(n>=versionNumber('1.21.70')?['creatorCameras']:[])] as Experiment[];
}
export function platformIssue(target: Target) {
  if (target.platform !== undefined && target.platform !== 'bedrock')
    return msg('compatibility.adapter',{platform:target.platform});
}
export function requireAdapter(target: Target) {
  const error = platformIssue(target);
  if (error) throw new EditorError(error);
}
export function checkVersion(value: unknown, target: string) {
  if (!versionNumber(target)) return msg('errors.target');
  if (typeof value !== 'string' || !versionNumber(value)) return msg('errors.noFormat');
  if (versionNumber(value) > versionNumber(target)) return msg('errors.format', { value, target });
}
export interface Decision {
  status: 'supported' | 'unsupported' | 'unknown' | 'experimental' | 'deprecated';
  allowed: boolean;
  reason?: Message;
  source?: string;
}
export const supported = (source?: string): Decision => ({status:'supported',allowed:true,source});
export const denied = (reason: Message, source?: string): Decision => ({status:'unsupported',allowed:false,reason,source});
export const unknown = (name: string, version: string): Decision =>
  ({status:'unknown',allowed:false,reason:msg('compatibility.unknown',{ name,version })});
export function experimental(ctx: Target, name: string, key: Experiment, source: string): Decision {
  return {status:'experimental', allowed:ctx.experiments?.[key] === true, source,
    reason:msg('compatibility.experimental',{name,flag:experimentNames[key]})};
}
export function engineDecision(input:Target, value:unknown): Decision {
  const bad = platformIssue(input);
  if (bad) return denied(bad);
  const engine = Array.isArray(value) && value.every(Number.isInteger) ? value.join('.') : value;
  if (typeof engine!=='string' || !versionNumber(engine)) return denied(msg('packs.invalidVersion'),'manifest');
  if (!release(input.version)) return unknown('min_engine_version',input.version);
  if (versionNumber(engine)>versionNumber(input.version))
    return denied(msg('errors.engine',{prefix:'',engine,version:input.version}),'manifest');
  return supported('manifest');
}
export function requireAllowed(verdict: Decision) {
  if (!verdict.allowed) throw new EditorError(verdict.reason!);
}
