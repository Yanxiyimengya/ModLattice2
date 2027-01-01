import type { Locale } from '../i18n';
import type { EditorId } from './editor/contract';
import type { EditorService } from './editor/service';
import type { Preferences } from './preferences';
import type { Event, Reply, Request } from './protocol';
import type { Shelf } from './shelf';
import type { SpeechStore } from './speech/store';
import type { Voice } from './voice';

export type AgentHistory<P extends EditorId> = Pick<Shelf<P>,
  'dispose' | 'threads' | 'get' | 'resume' | 'continuation' | 'page' | 'latest' | 'previous' | 'forget' | 'store' | 'captureHistory' | 'saveMcp' | 'mcpFile'>;
export type AgentPreferences = Pick<Preferences, 'profiles' | 'selectedProfile' | 'selectModel' | 'edit' | 'credential'>
  & Partial<Pick<Preferences,'catalogStatus'|'refreshCatalog'>>;
export type AgentVoice = Pick<Voice, 'handle' | 'sync' | 'close'>;

// Only the owning host can bind the page, show dialogs or open a confirmed link.
interface AgentWindow<P extends EditorId> {
  openArt?(folder:string):Promise<string>;
  saveMcp?(name:string):Promise<string|undefined>;
  send(session: string, event: Event<P>): void;
  watch(reset: () => void, unsubscribe: () => void): void;
  voice(partial: (take: string, text: string) => void): AgentVoice;
  chooseReference(): Promise<string | undefined>;
  saveHistory(scope:'all'|'thread',locale:Locale):Promise<string|undefined>;
  savePeer(active: string): Promise<string | undefined>;
  openPeer(): Promise<string | undefined>;
  visit(request: Extract<Request, {type: 'openLink' | 'loadImage'}>, locale: Locale, current: () => boolean): Promise<Reply>;
}

export interface ProjectHistoryLocation {root:string;id?:string}

export interface AgentHostPorts<P extends EditorId> {
  desktopTasks?(session:string):import('./mcp/workspace').DesktopTasks;
  mcpStore?():import('./mcp/manager').ServerStore;
  readonly window?: AgentWindow<P>;
  readonly speech: Pick<SpeechStore, 'status' | 'handle' | 'subscribe'>;
  preferences(): AgentPreferences;
  persistent(): boolean;
  shelf(key: string, changesProject: EditorService<P>['nativeMutation'], source:ProjectHistoryLocation): AgentHistory<P>;
}
