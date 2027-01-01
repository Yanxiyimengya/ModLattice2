import type {nativeWorkspace} from '../workspace';
import type {DesktopTasks} from '../agent/mcp/workspace';
import type {TargetId} from '../runtime/protocol';
export function projectTasks(projects:ReturnType<typeof nativeWorkspace>,session:string,selected?:(target:TargetId)=>void):DesktopTasks{
  const state=(s?:import('../runtime/protocol').RunState)=>s&&({
    id:s.id,target:s.target,action:s.action,phase:s.phase,launch:s.launch,deployed:s.deployed
  });
  return {
    revision:async()=>(await projects.api.projectHistory(session,'status')).revision,
    async targets(){
      const info=await projects.api.runtime(session,{type:'inspect'});
      return {selected:info.selected,state:state(info.state),
        targets:(info.targets??[]).map(({id,platform,version,configured})=>({id,platform,version,configured}))};
    },
    async execute(type,id,verify){
      const target=id as TargetId;
      if(type==='select'){
        await verify();
        const info=await projects.api.runtime(session,{type,target});
        selected?.(target);
        return {selected:info.selected};
      }
      const {objects}=await projects.agentIndex(session);
      const inputs=objects.flatMap(o=>o.hash?[{path:o.path,hash:o.hash}]:[]);
      const {revision,runtime}=await projects.api.projectBuild(session,{type:'list'});
      const context=runtime&&{revision,profile:runtime.profile,generation:runtime.generation};
      await verify();
      const info=await projects.api.runtime(session,{type,target,inputs,context});
      return {state:state(info.state)};
    }
  };
}
