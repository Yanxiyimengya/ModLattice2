export type Spec={name:string;description:string;inputSchema:object};
const text={type:'string',minLength:1,maxLength:128};
const shape=(properties:object,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const operation=shape({name:text,full:{type:'boolean',description:'Include file diffs and internal hashes.'},arguments:{type:'object',additionalProperties:true}},['name']);
const names={type:'array',items:text,minItems:1,maxItems:8};
const targets={target:text,targets:names};
export const entryPoints:Spec[]=[
  {name:'studio_sync',description:'Read authoring scope, targets, revision and selection before editing.',inputSchema:shape({})},
  {name:'project_tools',description:'List permitted operation names. Search by topic or pass names for exact input schemas.',inputSchema:shape({query:text,names})},
  {name:'project_call',description:'Run one operation discovered with project_tools. Use resource IDs and virtualFolder.',inputSchema:operation},
  {name:'project_batch',description:'Run 1–12 project operations in order. Use {"$ref":"0.value.resourceId"} for prior IDs. Stops on failure. Earlier writes remain committed.',inputSchema:shape({steps:{type:'array',minItems:1,maxItems:12,items:operation}},['steps'])},
  {name:'project_validate',description:'Validate saved content on all default targets, or select a subset. No files written.',inputSchema:shape({...targets,output:text,packId:text})},
  {name:'project_export',description:'Export saved targets to a fresh output folder. Returns paths, hashes and dependencies. Optional directory under the configured export root.',inputSchema:shape({...targets,directory:{...text,maxLength:512}})},
];
