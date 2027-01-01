// No paths, renderer handles or project capabilities cross this boundary.
export type ParticleSample = {
  document: Record<string,unknown>;
  sprite?: string;
};
export type ParticleTargets = Partial<Record<'peakParticles'|'width'|'height'|'depth'|'coverage',number>>;
export type ParticleJob = {
  versions: ParticleSample[];
  seed: number;
  ticks: number;
  times?: number[]; // integer simulation ticks, in ascending order
  background: 'dark'|'light';
  view: 'orthogonal'|'front'|'right'|'top'|'isometric';
  tune?: {target:ParticleTargets;iterations:number};
};
export type ParticleResult = {png:string;report:string};
export type ParticleRender = (job:ParticleJob,signal:AbortSignal)=>Promise<ParticleResult>;
