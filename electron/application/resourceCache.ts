// Each resource owns at most one cache key per render variant. Sharing a key
// between variants or repeated reads must not cause early eviction or leaks.
export class ResourceCache {
  private owners=new Map<string,Map<string,string>>();
  private counts=new Map<string,number>();
  constructor(private readonly dispose:(key:string)=>void){}
  count(key:string){return this.counts.get(key)??0;}
  retain(path:string,slot:string,key:string){
    let entries=this.owners.get(path);
    if(!entries)this.owners.set(path,entries=new Map());
    const old=entries.get(slot);
    if(old===key)return;
    entries.set(slot,key);
    this.counts.set(key,this.count(key)+1);
    if(old)this.release(old);
  }
  private release(key:string){
    const count=this.count(key)-1;
    if(count>0)this.counts.set(key,count);
    else{
      this.counts.delete(key);
      this.dispose(key);
    }
  }
  forget(paths:Iterable<string>){
    for(const path of paths){
      const entries=this.owners.get(path);
      if(!entries)continue;
      this.owners.delete(path);
      for(const key of entries.values())this.release(key);
    }
  }
  prune(live:ReadonlySet<string>){
    for(const path of this.owners.keys())if(!live.has(path))this.forget([path]);
  }
}
