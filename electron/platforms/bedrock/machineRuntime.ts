// Included only in packs that actually contain a machine. The native
// inventory keeps the opaque stack data. All writes happen on the server.
export const machineRuntime=`
const processors=new Map();
function attach(e,config){
  const old=processors.get(e.id);
  if(old&&old.entity.isValid)return old;
  const recipes=new Map(config.recipes.map(r=>[r.input,r]));
  const saved=JSON.parse(e.getDynamicProperty("machine")||"{}");
  const recipe=config.recipes.find(r=>signature(r)===saved.recipe);
  const m={entity:e,config,recipes,recipe,enabled:saved.enabled!==false,
    delay:Math.max(0,Math.min(config.interval-1,saved.delay||0)),
    progress:recipe?Math.max(0,Math.min(recipe.steps-1,saved.progress||0)):0,
    energy:Math.max(0,Math.min(config.capacity,saved.energy||0)),
    state:saved.enabled===false?"paused":"idle"};
  processors.set(e.id,m);
  return m;
}
function signature(r){return [r.input,r.take,r.output,r.give,r.steps,r.cost].join("|");}
function persist(m){
  m.entity.setDynamicProperty("machine",JSON.stringify({enabled:m.enabled,delay:m.delay,
    energy:m.energy,progress:m.progress,recipe:m.recipe?signature(m.recipe):undefined}));
}
function controls(m,check){
  const c=m.config;
  return Object.freeze({
    get inputSlot(){check();return c.layout.input;},
    get outputSlot(){check();return c.layout.output;},
    get energy(){check();return m.energy;},
    get capacity(){check();return c.capacity;},
    get state(){check();return m.state;},
    get enabled(){check();return m.enabled;},
    get progress(){check();return m.progress;},
    get duration(){check();return m.recipe?.steps??0;},
    setEnabled(on){
      check();
      if(typeof on!=="boolean")throw Error("machine enabled");
      const saved=m.enabled;
      m.enabled=on;
      try{persist(m);}catch(err){m.enabled=saved;throw err;}
      m.state=on?"idle":"paused";
    },
    addEnergy(value){
      check();
      if(!Number.isInteger(value)||value<0||value>2147483647)throw Error("machine energy");
      const delta=Math.min(c.capacity-m.energy,value);
      m.energy+=delta;
      try{if(delta)persist(m);}catch(err){m.energy-=delta;throw err;}
      return delta;
    }
  });
}
function product(r,old){
  // A missing item or an incompatible output stack pauses the recipe.
  let item;
  try{item=new ItemStack(r.output,1);}catch{return;}
  const count=(old?.amount??0)+r.give;
  if(item.typeId!==r.output||count>item.maxAmount||old&&!old.isStackableWith(item))return;
  item.amount=count;
  return item;
}
function processStep(m){
  const c=m.config,{input,output}=c.layout,inv=inventory(m.entity);
  const source=inv.getItem(input);
  let recipe=source&&m.recipes.get(source.typeId);
  if(recipe&&source.amount<recipe.take)recipe=undefined;
  const energy=Math.min(c.capacity,m.energy+c.generation);
  let dirty=m.energy!==energy||m.recipe!==recipe;
  if(m.recipe!==recipe){m.recipe=recipe;m.progress=0;}
  m.energy=energy;
  if(!recipe)m.state="idle";
  else{
    const old=inv.getItem(output);
    const result=product(recipe,old);
    if(!result)m.state="blocked";
    else if(m.energy<recipe.cost)m.state="starved";
    else{
      m.state="working";
      if(m.progress+1===recipe.steps){
        const left=source.amount-recipe.take;
        if(left)source.amount=left;
        inv.setItem(output,result);
        try{inv.setItem(input,left?source:undefined);}
        catch(err){inv.setItem(output,old);throw err;}
        m.recipe=undefined;m.progress=0;m.state="idle";
      }else m.progress++;
      m.energy-=recipe.cost;
      dirty=true;
    }
  }
  if(dirty)persist(m);
}
// Placement covers machines never opened by a player. Commands can initialize
// their block explicitly through blockEntities.get. Reattach on chunk load.
world.afterEvents.playerPlaceBlock.subscribe(({block})=>{
  if(config[block.typeId]?.machine)storage(block);
});
system.runInterval(()=>{
  for(const [id,m] of processors){
    const e=m.entity;
    if(!e.isValid){processors.delete(id);continue;}
    if(!m.enabled||++m.delay<m.config.interval)continue;
    m.delay=0;
    try{
      const b=e.dimension.getBlock(e.location);
      if(b&&matches(e,b))processStep(m);
    }catch(err){
      if(!m.warned)console.warn("ModLattice machine: "+err);
      m.warned=true;
    }
  }
},1);
`;

export const machineForm=`
function meter(x,max){
  const n=max?Math.floor(x*12/max):0;
  return "||||||||||||".slice(0,n)+"§8"+"||||||||||||".slice(n)+"§r "+x+"/"+max;
}
// Native action forms present a snapshot. No world mutation occurs until
// the selection and both inventories have been checked a second time.
function panel(m,bag,held,box,form,actions){
  const c=m.config,g=c.layout;
  const lines=[],stack=bag.getItem(held),inBox=box.getItem(g.input);
  form.title(c.title);
  const button=(label,fn)=>{form.button(label);actions.push(fn);};
  for(const role of Object.keys(g).sort((a,b)=>g[a]-g[b])){
    if(role==="energy"){lines.push("§e⚡ "+meter(m.energy,c.capacity));continue;}
    if(role==="progress"){lines.push("§b▶ "+meter(m.progress,m.recipe?.steps??0)+"  "+m.state);continue;}
    const slot=g[role],item=box.getItem(slot);
    const arrow=role==="input"?"↓":"↑";
    if(role==="input"&&stack&&m.recipes.has(stack.typeId)&&(!inBox||inBox.isStackableWith(stack)&&inBox.amount+stack.amount<=stack.maxAmount)){
      button("↓ "+(stack.nameTag||stack.typeId.split(":")[1])+" ×"+stack.amount,()=>{
        const current=bag.getItem(held),dest=box.getItem(slot);
        if(!sameStack(current,stack)||!sameStack(dest,inBox))return;
        if(!dest)bag.moveItem(held,slot,box);
        else if(dest.isStackableWith(current)&&dest.amount+current.amount<=dest.maxAmount){
          const previous=dest.clone();
          dest.amount+=current.amount;
          box.setItem(slot,dest);
          try{bag.setItem(held);}catch(err){box.setItem(slot,previous);throw err;}
        }
      });
    }
    if(item)button((role==="input"?"↩":"↑")+" "+(item.nameTag||item.typeId.split(":")[1])+" ×"+item.amount,()=>{
      const dest=empty(bag);
      if(dest>=0&&sameStack(box.getItem(slot),item))box.moveItem(slot,dest,bag);
    });
    else if(role==="input"&&!stack)lines.push(arrow+" "+c.recipes[0].input.split(":")[1]);
  }
  form.body(lines.join("\\n"));
  button("↻",()=>{});
}
function sameStack(a,b){return a&&b?a.typeId===b.typeId&&a.amount===b.amount&&a.nameTag===b.nameTag:a===b;}
`;
