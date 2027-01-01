import { DatabaseSync } from 'node:sqlite';
import { openProjectArchive } from './projectArchive';
import type { ProjectHistoryLocation } from './ports';
import { EncryptedStore, taskSchema, type Store } from './node/store';
import { check } from './core/data';
import { canResume } from './core/protocol';
import type {MediaFile} from './mcp/media';
import { checkpointDialogue, checkpointDiagnostic, checkpointReport, supersedeProposal } from './core/harness';
import type { HistoryCapture, HistoryRecord } from './historyExport';
import type { Message, Thread } from './protocol';
import type { EditorId, InputFile } from './editor/contract';

export type Meta<P extends EditorId> = Omit<Message, 'report' | 'id' | 'seq'> & {
  replay?: import('./providers/effort').Continuation[];
  generation: string;
  active: string;
  handle: string;
  baseline?: number;
  // Only a clean, exact disk snapshot may be rebound when a material-only
  // review was deferred and this same project is reopened.
  baselineDisk?: string;
  waitingAssetReview?: {tool:'external_assets_authorize'|'texture_import';operation:string;target:string};
  planRevision?: number;
  images: string[];
  visual?:import('./providers/image').VisualContext;
  hasVisual?:boolean;
  peer: string;
  // Absent for checkpoints made with the original tool registry.
  workspace?: boolean;
  files?: InputFile<P>[];
  plainContext?: boolean;
  // v1 checkpoints predate plainContext.
  groupText?: boolean;
  hasMedia?: boolean;
};
interface Row<P extends EditorId> {
  archive: string;
  meta: Meta<P>;
  payload: string;
}

const pageSize = 16;
const header = (thread: string) => 'head/' + thread;
const media = (id: string) => 'media/' + id;
const visualRow=(id:string)=>'visual/'+id;
function mediaPrefix(thread:string,operation?:string){
  check(/^[0-9a-f-]{36}$/.test(thread)&&(!operation||/^[0-9a-f-]{36}$/.test(operation)),'bad_args');
  return 'mcp/'+thread+'/'+(operation?operation+'/':'');
}
const short = (value: string) => value.slice(0, 240).replace(/\s+/g, ' ').trim();

// The index contains opaque IDs, an immutable sequence and a follow-up flag.
// Titles, snippets, model IDs and timestamps stay inside authenticated records.
export class Shelf<P extends EditorId> {
  private db: DatabaseSync;
  private entries: EncryptedStore;
  private readonly archiveId:string;
  private readonly guard:()=>void;
  constructor(private readonly project:string,private readonly changesProject:(name:string)=>boolean,
    source?:ProjectHistoryLocation) {
    const archive=openProjectArchive(project,source);
    this.db=archive.db;
    this.archiveId=archive.id;
    this.guard=archive.guard;
    try {
      this.db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL');
      this.db.exec('BEGIN IMMEDIATE');
      const rows=this.db.prepare('SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL').all();
      // A .agent directory is portable input. Only open our fixed tables/indexes;
      // unknown schema is rejected without conversion, overwrite or recovery.
      const tables:Record<string,string>={
        ml_task:taskSchema,
        ml_message:'CREATE TABLE ml_message(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, thread TEXT NOT NULL, follow INTEGER NOT NULL) STRICT',
        sqlite_sequence:'CREATE TABLE sqlite_sequence(name,seq)',
        ml_page:'CREATE INDEX ml_page ON ml_message(thread,seq)',
        ml_prior:'CREATE INDEX ml_prior ON ml_message(thread,seq) WHERE follow=1',
      };
      check(!rows.length || (rows.length===Object.keys(tables).length && rows.every(r=>
        typeof r.name==='string' && Object.hasOwn(tables,r.name) && r.sql===tables[r.name])),'corrupt');
      this.entries=new EncryptedStore(this.db,archive.key);
      if(!rows.length) {
        this.db.exec([tables.ml_message,tables.ml_page,tables.ml_prior].join(';'));
        this.entries.save('archive/v1',0,this.archiveId);
      } else check(this.entries.read('archive/v1')?.payload===this.archiveId,'scope_changed');
      this.db.exec('COMMIT');
    } catch(error) {
      this.db.close();
      throw error;
    } finally {archive.key.fill(0);}
  }
  private transaction(fn: () => void) {
    this.guard();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  dispose() {
    this.entries.dispose();
    this.db.close();
  }
  private row(id: string) {
    check(/^[0-9a-f-]{36}$/.test(id), 'bad_args');
    const e = this.entries.read(id);
    if (!e) return;
    const { archive, meta, payload }: Row<P> = JSON.parse(e.payload);
    const data = JSON.parse(payload);
    check(
      data.id === id &&
        archive === this.archiveId && typeof data.binding.identity.project === 'string' &&
        data.binding.identity.actor === 'editor' &&
        data.binding.identity.session === meta.thread &&
        data.binding.generation === meta.generation,
      'scope_changed'
    );
    return { meta, payload, version: e.version, status: data.status as Thread['status'], local: data.binding.identity.project===this.project };
  }
  private index(id: string, meta: Meta<P>, status: Thread['status'], at: number, newTask=false) {
    const { thread, mode, profile, goal } = meta;
    const old = this.entries.read(header(thread));
    if (newTask && old && (JSON.parse(old.payload) as Thread).status==='waiting') {
      const previous=this.latest(thread);
      const row=previous ? this.row(previous) : undefined;
      if (previous && row?.local && row.meta.thread===thread) {
        const payload=supersedeProposal(row.payload);
        if (payload) {
          this.entries.save(previous,row.version,JSON.stringify({
            archive:this.archiveId,meta:row.meta,payload
          }));
        }
      }
    }
    const follow = Number(!!profile && status === 'succeeded');
    const changed = this.db.prepare('UPDATE ml_message SET follow=? WHERE id=? AND thread=?').run(follow, id, thread);
    if (!changed.changes)
      this.db.prepare('INSERT INTO ml_message(id,thread,follow) VALUES(?,?,?)').run(id, thread, follow);
    const title = old ? (JSON.parse(old.payload) as Thread).title : short(goal);
    const summary: Thread = { thread, title, preview: short(goal), at, mode, profile, status };
    this.entries.save(header(thread), old?.version ?? 0, JSON.stringify(summary));
  }
  threads(): Thread[] {
    this.guard();
    const ids = this.db.prepare("SELECT id FROM ml_task WHERE id GLOB 'head/*'").all();
    return ids.map(({ id }) => {
      const head: Thread = JSON.parse(this.entries.read(String(id))!.payload);
      check(header(head.thread) === id, 'corrupt');
      return head;
    }).sort((a, b) => b.at - a.at || a.thread.localeCompare(b.thread));
  }
  get(id: string) {
    this.guard();
    return this.message(id);
  }
  private message(id: string) {
    const row = this.row(id);
    check(row, 'not_found');
    const index = this.db.prepare('SELECT seq FROM ml_message WHERE id=? AND thread=?').get(id,row.meta.thread);
    check(index, 'corrupt');
    return {message:this.messageView(id,Number(index.seq),row.meta,row.local,checkpointReport(row.payload,this.changesProject)),meta:row.meta};
  }
  private messageView(id:string,seq:number,meta:Meta<P>,local:boolean,report:Message['report']):Message {
    const {thread,at,goal,mode,profile,attachments,reference}=meta;
    return {id,seq,thread,at,goal,mode,permission:meta.permission,effort:meta.effort,profile,attachments,reference,
      ...(local?{}:{historyOnly:true as const}),report,...(meta.activity?{activity:meta.activity}:{})};
  }
  // Capture only the requested project's thread headers and a stable index
  // waterline. Each record must match its authenticated checkpoint version;
  // concurrent edits abort instead of silently mixing missing/newer history.
  captureHistory(thread?:string):HistoryCapture {
    this.guard();
    check(thread===undefined||typeof thread==='string'&&/^[0-9a-f-]{36}$/.test(thread),'bad_args');
    let threads:Thread[],rows:ReturnType<ReturnType<DatabaseSync['prepare']>['all']>;
    this.db.exec('BEGIN');
    try {
      if(thread!==undefined){
        const entry=this.entries.read(header(thread));check(entry,'not_found');
        const head=JSON.parse(entry.payload) as Thread;check(head.thread===thread,'corrupt');
        threads=[head];
      }else threads=this.threads();
      const ids=new Set(threads.map(t=>t.thread));
      rows=this.db.prepare('SELECT m.id,m.thread,m.seq,t.version FROM ml_message m LEFT JOIN ml_task t ON t.id=m.id'+
        (thread!==undefined?' WHERE m.thread=?':'')+' ORDER BY m.seq ASC').all(...(thread!==undefined?[thread]:[]));
      check(rows.every(r=>typeof r.thread==='string'&&ids.has(r.thread)&&Number.isSafeInteger(Number(r.version))&&Number(r.version)>0),'corrupt');
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
    const capturedAt=Date.now(),projectId=this.archiveId,capturedSeq=Number(rows.at(-1)?.seq??0);
    const self=this;
    return {projectId,capturedAt,capturedSeq,threads,thread,count:rows.length,*records():IterableIterator<HistoryRecord>{
      for(const index of rows){
        self.guard();
        const id=String(index.id),row=self.row(id);
        check(row&&row.meta.thread===index.thread,'corrupt');
        check(row.version===Number(index.version),'concurrent');
        const diagnostic=checkpointDiagnostic(row.payload,self.changesProject);
        yield {
          ...self.messageView(id,Number(index.seq),row.meta,row.local,diagnostic.report),
          checkpointVersion:row.version,audit:diagnostic.audit,
          ...(diagnostic.pending?{pending:diagnostic.pending}:{}),
          media:{attachments:'names-only',resumableInputs:row.meta.hasMedia?'retained-not-exported':'not-retained-or-unrecorded',
            visualContext:row.meta.hasVisual?'retained-not-exported':'not-retained-or-unrecorded'}
        };
      }
    }};
  }
  // Starting a fresh run after a reconnect must never rebind the old
  // authority, pending calls, model tokens, attachment grants or approvals.
  continuation(id:string,thread:string,profile:string,goal:string){
    this.guard();
    const row=this.row(id);
    check(row?.local&&row.meta.thread===thread&&row.meta.profile&&row.meta.goal===goal&&
      row.status!=='succeeded'&&!goal.trim().startsWith('/'),'scope_changed');
    const prior=checkpointDialogue(row.payload,this.changesProject);
    check(!prior.proposal,'scope_changed');
    const {report,pending}=checkpointDiagnostic(row.payload,this.changesProject);
    const context='\n[Task continuation. Check current state first. Do not repeat completed or unconfirmed writes. Previous grants and attachments are not carried over.]';
    if(row.meta.profile!==profile)return {history:[],context};
    const completed=report.turns.flatMap(t=>t.outcomes).slice(-16).map(o=>o.result.ok?
      [o.call.name,'ok']:[o.call.name,o.result.error,o.result.action,o.result.hint?.slice(0,240)]);
    const outstanding=pending?.calls.slice(0,8).map(p=>[p.call.name,p.state]);
    return {history:prior.history,context:context+'\n'+JSON.stringify({status:row.status,completed,outstanding})};
  }
  resume(id: string): Meta<P> {
    this.guard();
    const row = this.row(id);
    check(row, 'not_found');
    check(row.local,'scope_changed');
    check(canResume(row.status,!!row.meta.profile)||JSON.parse(row.payload).retryStep===true,'not_ready');
    const result={...row.meta};
    if(row.meta.hasMedia){
      const entry=this.entries.read(media(id));check(entry,'corrupt');
      const {project,thread,files,images}=JSON.parse(entry.payload);
      check(project===this.archiveId&&thread===row.meta.thread,'scope_changed');
      result.files=files;result.images=images;
    }
    if(row.meta.hasVisual){
      const entry=this.entries.read(visualRow(id));check(entry,'corrupt');
      const {project,thread,visual}=JSON.parse(entry.payload);
      check(project===this.archiveId&&thread===row.meta.thread,'scope_changed');
      result.visual=visual;
    }
    return result;
  }
  page(thread?: string, before?: number, after?: number) {
    this.guard();
    check(thread === undefined || (typeof thread === 'string' && /^[0-9a-f-]{36}$/.test(thread)), 'bad_args');
    check(before === undefined || after === undefined, 'bad_args');
    const cursor = before ?? after ?? Number.MAX_SAFE_INTEGER;
    check(Number.isSafeInteger(cursor) && cursor > 0, 'bad_args');
    const forward = after !== undefined;
    const sql = 'SELECT id FROM ml_message WHERE ' + (thread ? 'thread=? AND ' : '') +
      (forward ? 'seq>? ORDER BY seq ASC' : 'seq<? ORDER BY seq DESC') + ' LIMIT ?';
    const rows = this.db.prepare(sql).all(...(thread ? [thread] : []), cursor, pageSize + 1);
    const messages = rows.slice(0, pageSize).map(({ id }) => {
      const { message } = this.message(String(id));
      check(!thread || message.thread === thread, 'corrupt');
      return message;
    });
    if (!forward) messages.reverse();
    return { messages, older: forward || rows.length > pageSize, newer: forward ? rows.length > pageSize : before !== undefined };
  }
  latest(thread:string) {
    this.guard();
    const last=this.db.prepare('SELECT id FROM ml_message WHERE thread=? ORDER BY seq DESC LIMIT 1').get(thread);
    return last && String(last.id);
  }
  // Text context is scoped by project, thread and model profile. Profile IDs
  // rotate with destination or credential changes. Never jump over a rejected,
  // cancelled or unrelated message to find an older "successful" proposal.
  previous(thread:string,profile:string,peer:string) {
    const id=this.latest(thread);
    if (!id || !profile || (peer&&!peer.startsWith('mcp:'))) return;
    const row=this.row(id);
    if (!row || row.meta.thread!==thread || row.meta.profile!==profile || (row.meta.peer??'')!==peer) return;
    const item=checkpointDialogue(row.payload,this.changesProject);
    if (row.status!=='succeeded' && !(['waiting','running','paused'].includes(row.status) && item.proposal)) return;
    // Portable dialogue may inform a new turn, never resume/confirm an operation
    // or reuse a previous grant from another location or copied worktree.
    if(!row.local && row.status!=='succeeded')return;
    return {...item,id,goal:row.meta.goal,local:row.local,proposal:row.local?item.proposal:undefined};
  }
  // Independent authenticated records survive successful tasks. Never page
  // binary data into summaries, model transcripts or exported diagnostics.
  saveMcp(task:string,thread:string,operation:string,files:MediaFile[]){
    this.transaction(()=>{
      const row=this.row(task);
      check(row?.local&&row.meta.thread===thread&&row.status==='running','scope_changed');
      const prefix=mediaPrefix(thread,operation);
      const total=Number(this.db.prepare('SELECT coalesce(sum(length(sealed)),0) AS n FROM ml_task WHERE id GLOB ?')
        .get(mediaPrefix(thread)+'*')?.n);
      check(total+files.reduce((n,f)=>n+f.base64.length+(f.preview?.length??0),0)<=256*1024*1024,'too_large');
      files.forEach(({preview,...file},i)=>{
        this.entries.save(prefix+i,0,JSON.stringify(file));
        if(preview)this.entries.save(prefix+i+'/preview',0,preview);
      });
    });
  }
  mcpFile(thread:string,operation:string,slot:number,preview:boolean):MediaFile{
    this.guard();
    check(operation&&Number.isInteger(slot)&&slot>=0&&slot<16,'bad_args');
    const row=this.entries.read(mediaPrefix(thread,operation)+slot+(preview?'/preview':''));
    check(row,'not_found');
    if(preview)return {name:'preview.png',mimeType:'image/png',base64:row.payload.split(',')[1]!};
    const file=JSON.parse(row.payload);
    check(typeof file.name==='string'&&typeof file.mimeType==='string'&&typeof file.base64==='string','corrupt');
    return file;
  }
  forget(thread: string) {
    check(typeof thread === 'string' && /^[0-9a-f-]{36}$/.test(thread), 'bad_args');
    this.transaction(() => {
      const remove = this.db.prepare('DELETE FROM ml_task WHERE id=?');
      for (const { id } of this.db.prepare('SELECT id FROM ml_message WHERE thread=?').all(thread)) {
        check(this.row(String(id))?.meta.thread === thread, 'corrupt');
        remove.run(id);
        remove.run(media(String(id)));
        remove.run(visualRow(String(id)));
      }
      this.db.prepare('DELETE FROM ml_message WHERE thread=?').run(thread);
      this.db.prepare('DELETE FROM ml_task WHERE id GLOB ?').run(mediaPrefix(thread)+'*');
      remove.run(header(thread));
    });
  }
  store(meta: Meta<P>): Store {
    let storedImages = meta.hasMedia ? meta.images.length : -1;
    let storedVisual=meta.hasVisual?meta.visual?.revision??-1:-1;
    return {
      read: (id) => {
        this.guard();
        const row=this.row(id);
        check(!row || row.local,'scope_changed');
        return row;
      },
      save: (id, version, payload) => this.transaction(() => {
        const state=JSON.parse(payload);
        check(state.id===id && state.binding?.identity?.project===this.project &&
          state.binding.identity.actor==='editor' && state.binding.identity.session===meta.thread &&
          state.binding.generation===meta.generation,'scope_changed');
        const status: Thread['status'] = state.status;
        const keep = canResume(status,!!meta.profile)||state.retryStep===true;
        // Store potentially large inputs once. Page reads and repeated
        // write-ahead checkpoints never deserialize or rewrite these bytes.
        const { images, files, thread } = meta;
        const hasMedia = keep && !!(images.length || files?.length);
        // A tool may append a new, immutable image between model calls.
        if (hasMedia && storedImages !== images.length) {
          const previous = this.entries.read(media(id));
          this.entries.save(media(id), previous?.version ?? 0, JSON.stringify({ project: this.archiveId, thread, images, files }));
          storedImages = images.length;
        }
        const visual=meta.visual;
        const hasVisual=keep&&!!visual&&(visual.next>0||!!visual.disabled);
        if(hasVisual&&storedVisual!==visual.revision){
          const previous=this.entries.read(visualRow(id));
          this.entries.save(visualRow(id),previous?.version??0,JSON.stringify({project:this.archiveId,thread,visual}));
          storedVisual=visual.revision;
        }
        if(!keep)this.db.prepare('DELETE FROM ml_task WHERE id IN (?,?)').run(media(id),visualRow(id));
        const saved = { ...meta, replay: keep ? meta.replay : undefined, images: [], files: undefined, hasMedia,visual:undefined,hasVisual };
        this.entries.save(id, version, JSON.stringify({ archive:this.archiveId, meta: saved, payload }));
        this.index(id, meta, status, Date.now(),version===0);
      }),
    };
  }
}
