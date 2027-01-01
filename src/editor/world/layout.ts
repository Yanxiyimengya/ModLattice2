import {computed,shallowRef,watch} from 'vue';
import {restoreDockLayout,type DockLayout,type DockNode,type DockGroup} from 'lattice-ui';
import {labels} from './labels';

function defaults(embedded:boolean):DockLayout{
  return {version:1,activeGroup:'viewport',
    root:{kind:'split',id:'workspace',direction:'horizontal',ratio:embedded?68:73,
      start:{kind:'group',id:'viewport',tabs:['scope'],active:'scope'},
      end:{kind:'split',id:'tools',direction:'vertical',ratio:embedded?48:44,
        start:{kind:'group',id:'inspector',tabs:['scene','lighting'],active:'scene'},
        end:{kind:'group',id:'palette',tabs:['materials'],active:'materials'},
      },
    },
  };
}
const panels=['scope','scene','lighting','materials'] as const;
function groups(node:DockNode):DockGroup[]{
  return node.kind==='group'?[node]:[...groups(node.start),...groups(node.end)];
}

// Migrate the three-column preset while retaining tab choices and customized groups.
function stackSidebar(layout:DockLayout):DockLayout{
  const {root}=layout;
  if(root.kind!=='split'||root.id!=='workspace'||root.direction!=='horizontal'||
    root.start.kind!=='split'||!['tools','view'].includes(root.start.id)||root.start.direction!=='horizontal'||
    root.start.start.kind!=='group'||root.start.start.active!=='scope'||
    root.start.end.kind!=='group'||root.start.end.active!=='materials'||
    root.end.kind!=='group'||!root.end.tabs.includes('scene')||!root.end.tabs.includes('lighting'))return layout;
  return {...layout,root:{...root,ratio:root.ratio===77?73:root.ratio,start:root.start.start,
    end:{...root.start,direction:'vertical',ratio:44,start:root.end,end:root.start.end}}};
}

// Validate the previous partition before pruning its retired tab, including a
// detached items-only group. Preserve the user's ratios and active panel.
export function restoreWorldLayout(raw:string,tabs:{id:string;label:string}[],embedded=false){
  const existing=restoreDockLayout(raw,tabs);
  if(existing)return stackSidebar(existing);
  const old=restoreDockLayout(raw,[...tabs,{id:'items',label:''}]);
  if(!old)return defaults(embedded);
  function prune(node:DockNode):DockNode|undefined{
    if(node.kind==='group'){
      const tabs=node.tabs.filter(id=>id!=='items');
      if(tabs.length)return {...node,tabs,active:node.active==='items'?tabs[0]:node.active};
      return;
    }
    const start=prune(node.start),end=prune(node.end);
    return start&&end?{...node,start,end}:start??end;
  }
  const root=prune(old.root)!;
  const remaining=groups(root);
  return stackSidebar({version:1,root,activeGroup:remaining.find(g=>g.id===old.activeGroup)?.id??remaining[0].id});
}
export function useWorldLayout(embedded=false){
  const tabs=computed(()=>panels.map(id=>({id,label:labels()[id]})));
  const key=embedded?'ml2:structure:dock:1':'ml2:world:dock:1';
  let saved='';
  try{saved=localStorage.getItem(key)??'';}catch{/* The editor also works without local storage. */}
  const layout=shallowRef(restoreWorldLayout(saved,tabs.value,embedded));
  function reveal(id:typeof panels[number]){
    const current=layout.value;
    const group=groups(current.root).find(g=>g.tabs.includes(id));
    if(!group||group.active===id)return;
    const select=(node:DockNode):DockNode=>node.kind==='group'?
      (node===group?{...node,active:id}:node):{...node,start:select(node.start),end:select(node.end)};
    layout.value={...current,root:select(current.root)};
  }
  reveal('scope');
  watch(layout,value=>{
    try{localStorage.setItem(key,JSON.stringify(value));}catch{/* Storage quota must not interrupt a drag. */}
  });
  return {tabs,layout,reset:()=>layout.value=defaults(embedded),reveal};
}
