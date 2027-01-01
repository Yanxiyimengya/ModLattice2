import tags from './biomeTags.json';
import {context,platformIssue,type TargetLike} from './target';

// "Used by a spawn rule" does not imply that a sample actually declares this
// tag. Custom packs can also attach arbitrary tags to their biomes.
export interface TagEvidence {observed?:boolean; example?:boolean; members?:readonly string[]}
const empty:ReadonlyMap<string,TagEvidence>=new Map();
const cache=new Map<string,ReadonlyMap<string,TagEvidence>>();
export function biomeTags(input:TargetLike):ReadonlyMap<string,TagEvidence> {
  const ctx=context(input);
  if (platformIssue(ctx) || !Object.hasOwn(tags.profiles,ctx.version)) return empty;
  const saved=cache.get(ctx.version);
  if (saved) return saved;
  const profile=tags.profiles[ctx.version as keyof typeof tags.profiles];
  const rows=new Map<string,TagEvidence>();
  for (const id of tags.observations[profile.observed]) rows.set(id,{observed:true});
  for (const id of tags.examples[profile.examples]) rows.set(id,{...rows.get(id),example:true});
  if (profile.members!==null) for (const [id,names] of Object.entries<string[]|undefined>(tags.declarations[profile.members]))
    if (names) rows.set(id,{...rows.get(id),members:names.map(n=>'minecraft:'+n)});
  cache.set(ctx.version,rows);
  return rows;
}
// is_biome takes a closed type enumeration in the filter reference. It does
// not use the identifiers from the biome registry or the open set of tags.
export function biomeTypes(input:TargetLike):readonly string[] {
  const ctx=context(input);
  if (platformIssue(ctx) || !Object.hasOwn(tags.profiles,ctx.version)) return [];
  const profile=tags.profiles[ctx.version as keyof typeof tags.profiles];
  return tags.filterTypes[profile.types];
}
export function tagSummary(input:TargetLike,name:string,limit=12) {
  const row=biomeTags(input).get(name);
  return {status:row?.members?'declared':row?.observed?'observed':row?.example?'example':'unknown',
    observedInSpawnRules:!!row?.observed,inDocumentation:!!row?.example,
    ...(row?.members?{sampleCount:row.members.length,sampleMembers:row.members.slice(0,limit),
      truncated:row.members.length>limit}:{})};
}
