import {listDeliveries} from './workspace';

export interface TrackedAsset {asset:string;revision:number;baseline:string}
// A desktop session can opt in only after reviewing an already imported asset.
// Never replay pre-existing directories, including after an undo or a reopen.
export class ArtworkFollower {
  private tracked=new Map<string,TrackedAsset>();
  private seen=new Set<string>();
  private timer?:NodeJS.Timeout;
  private running=false;
  private closed=false;
  private issues=new Map<string,string>();
  constructor(private root:string,private available:()=>boolean,
    private apply:(folder:string,current:TrackedAsset)=>Promise<TrackedAsset>){}
  status(){
    return {following:[...this.tracked.keys()],paused:[...this.issues.keys()]};
  }
  async add(record:TrackedAsset){
    const {folders}=await listDeliveries(this.root);
    if(this.closed)return;
    for(const folder of folders)if(folder.startsWith(record.asset+'-v'))this.seen.add(folder);
    this.tracked.set(record.asset,record);
    this.issues.delete(record.asset);
    this.timer??=setInterval(()=>void this.poll(),2500);
    this.timer.unref();
  }
  remove(asset:string){
    this.tracked.delete(asset);
    this.issues.delete(asset);
    if(!this.tracked.size){clearInterval(this.timer);this.timer=undefined;this.seen.clear();}
  }
  close(){
    this.closed=true;
    clearInterval(this.timer);
    this.tracked.clear();
  }
  async poll(){
    if(this.closed||this.running||!this.available())return;
    this.running=true;
    try{
      const {folders}=await listDeliveries(this.root);
      for(const folder of folders){
        if(this.closed||!this.available())return;
        const match=/^(.+)-v(\d+)$/.exec(folder);
        if(!match)continue;
        const record=this.tracked.get(match[1]);
        if(!record||this.issues.has(record.asset)||this.seen.has(folder)||Number(match[2])<=record.revision)continue;
        this.seen.add(folder);
        try{
          const next=await this.apply(folder,record);
          if(this.tracked.get(record.asset)===record)this.tracked.set(record.asset,next);
        }catch{
          // Any conflict pauses the subscription. A manual review is required to resume.
          if(this.tracked.get(record.asset)===record)this.issues.set(record.asset,folder);
        }
      }
    }catch{
      for(const key of this.tracked.keys())this.issues.set(key,'');
    }finally{this.running=false;}
  }
}
