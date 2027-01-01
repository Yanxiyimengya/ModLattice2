// Expand only published schema versions. This is a property projection of the existing
// inventory, not an additional source of registration or permission to author.
import fs from 'node:fs';
import path from 'node:path';
export function projectFields(root,schemas,ids){
  const result={},json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
  function node(s,file,ancestors=[]){
    if(s.$ref){
      const p=path.resolve(path.dirname(file),decodeURIComponent(s.$ref));
      if(ancestors.includes(p))return {type:'opaque'};
      return {...node(json(p),p,[...ancestors,p]),...copy(s)};
    }
    if(s.oneOf||s.anyOf)return {type:'union',choices:(s.oneOf??s.anyOf).map(v=>node(v,file,ancestors)),...copy(s)};
    const spec={type:s.type??'opaque',...copy(s)};
    if(s.properties)spec.fields=Object.fromEntries(Object.entries(s.properties).filter(([,f])=>!f.deprecated).map(([k,f])=>[k,
      (k==='filters'||k.endsWith('_filters'))&&file.includes(path.sep+'entity'+path.sep)?{type:'filter'}:node(f,file,ancestors)]));
    if(s.items&&!Array.isArray(s.items))spec.item=node(s.items,file,ancestors);
    if(s.required?.length)spec.required=s.required;
    if(s.additionalProperties?.type||s.additionalProperties?.$ref)spec.map=node(s.additionalProperties,file,ancestors);
    if(s.enum)spec.values=s.enum;
    return spec;
  }
  function copy(s){
    const out={};
    for(const [from,to] of Object.entries({minimum:'min',maximum:'max',exclusiveMinimum:'gt',exclusiveMaximum:'lt',minItems:'minItems',maxItems:'maxItems',pattern:'pattern','x-format-version':'format'}))
      if(s[from]!==undefined)out[to]=s[from];
    if(['string','number','boolean'].includes(typeof s.default))out.initial=typeof s.default==='number'?Number(s.default.toPrecision(8)):s.default;
    return out;
  }
  const doc=json(path.join(root,'metadata/doc_modules/entities.json')).nodes.find(n=>n.name==='Server Entity Documentation');
  const props=doc.nodes.flatMap(n=>n.nodes??[]).filter(n=>n.name?.startsWith('minecraft:'));
  function fromDoc(f){
    const type={Decimal:'number',Integer:'integer',String:'string',Boolean:'boolean','Minecraft Filter':'filter',Trigger:'event'}[f.type];
    if(type){
      const spec={type};
      if(f.default!==undefined){
        if(type==='boolean')spec.initial=f.default==='true';
        if(['number','integer'].includes(type)&&Number.isFinite(Number(f.default)))spec.initial=Number(f.default);
      }
      return spec;
    }
    if(f.type?.startsWith('Range'))return {type:'union',choices:[{type:'number'},{type:'array',item:{type:'number'},minItems:2,maxItems:2}]};
    const children=f.nodes?.length?{type:'object',fields:Object.fromEntries(f.nodes.filter(n=>n.name).map(n=>[n.name,fromDoc(n)]))}:null;
    if(f.type==='JSON Object'&&children)return children;
    if(['List','Array'].includes(f.type)&&children)return {type:'array',item:children};
    return {type:'opaque'};
  }
  for(const [k,[sub,filename]] of Object.entries(schemas)){
    if(k==='item')continue; // Keep the item catalog's reviewed union schemas.
    const dir=path.join(root,'metadata/json_schemas',sub);
    const fmt=fs.readdirSync(dir).filter(x=>/^1\.\d+\.\d+$/.test(x)&&fs.existsSync(path.join(dir,x,filename+'.json'))).sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).at(-1);
    const file=path.join(dir,fmt,filename+'.json');
    const table=result[k]={};
    for(const [name,def] of Object.entries(json(file).properties??{})){
      const id=name.slice(10);
      if(!Object.hasOwn(ids[k],id)||def.deprecated)continue;
      let value=node(def,file);
      if(k==='entity'&&value.type==='opaque'){
        const d=props.find(n=>n.name===name);
        if(d?.nodes?.length)value={type:'object',doc:true,fields:Object.fromEntries(d.nodes.filter(n=>n.name).map(f=>[f.name,fromDoc(f)]))};
      }
      if(value.type!=='opaque')table[id]=value;
    }
  }
  return result;
}
