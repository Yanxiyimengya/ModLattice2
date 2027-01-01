import {compatible,itemProfile,loaders,type Loader} from '../../../application/itemTargets';
import type {ProjectEdit,ProjectSnapshot} from '../../../kernel';
import {failure} from '../../../i18n';

// The editor, agent preflight and projection writer must agree on exactly
// which existing profiles can be reused. Never rewrite a user's version lock.
export function targetProfiles(snapshot?:ProjectSnapshot){
  const missing:ProjectEdit[]=[],blocked:Loader[]=[];
  for(const loader of loaders){
    const pin=itemProfile(loader),saved=snapshot?.profiles.get(pin.id);
    if(!saved)missing.push({path:'profiles/'+pin.id+'.json',value:{...pin}});
    else if(!compatible(saved,loader))blocked.push(loader);
  }
  return {missing,blocked};
}

export function provisionTargets(snapshot?:ProjectSnapshot){
  const {missing,blocked}=targetProfiles(snapshot);
  if(blocked.length)throw failure('studio.sharedInvalid',{id:'java-'+blocked[0],field:'profile'});
  return missing;
}
