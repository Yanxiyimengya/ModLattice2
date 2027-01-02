import { app, dialog, safeStorage, type BrowserWindow } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { check, clean, noSecrets, own, uid } from './node/data';
import { checkedBudget } from './providers/budget';
import { apiURL } from './providers/remote';
import { discoverModels } from './providers/discovery';
import {ModelCatalog} from '../model-capabilities/catalog';
import { endpointFor, endpoints, modelId, modelLimit, type Vendor } from './providers/wire';
import { profileAvailable, type ModelEntry, type Profile, type Request } from './protocol';
import { cleanControl, levels, manualLevels, switchOverride, type Effort } from './providers/effort';

interface Provider {
  id: string;
  enabled?: boolean;
  vendor: Vendor;
  endpoint: string;
  models: (ModelEntry & { id: string })[];
  sealed?: string;
}
type LegacyProfile = Omit<Profile, 'provider'> & { sealed?: string };
interface ModelChoice { provider: string; model: string }
interface StoredSettings { providers?: Provider[]; profiles?: LegacyProfile[]; selectedModel?: ModelChoice }
type SettingsRequest = Extract<Request, { type: 'configure' | 'discover' | 'remove' | 'setProviderEnabled' }>;

export function secureStorage() {
  return (
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  );
}
export function agentFolder() {
  const root = join(app.getPath('userData'), 'agent');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  return root;
}
let shared:ModelCatalog|undefined;
export class Preferences {
  private catalog=shared??=new ModelCatalog(join(agentFolder(),'catalog'));
  get catalogStatus(){return this.catalog.status;}
  refreshCatalog(force=false){return this.catalog.refresh(force);}
  private readonly file = join(agentFolder(), 'settings.json');
  private providers: Provider[] = [];
  constructor(private win: BrowserWindow) {
    if (!existsSync(this.file)) return;
    const raw = this.readSettings()!;
    if (Array.isArray(raw.providers)) this.providers = raw.providers;
    else {
      // Old profiles may use different keys at the same URL. Keep them separate
      // and preserve their IDs, without decrypting anything at startup.
      check(Array.isArray(raw.profiles), 'corrupt');
      this.providers = raw.profiles.map(({ id, vendor, endpoint, model, vision, sealed }) => ({
        id, vendor, endpoint, sealed, models: [{ id, model, vision }],
      }));
    }
  }
  private readSettings(): StoredSettings | undefined {
    return existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : undefined;
  }
  private selectedModel(): ModelChoice | undefined {
    const value=this.readSettings()?.selectedModel;
    return value && typeof value.provider==='string' && typeof value.model==='string' ? value : undefined;
  }
  private save(providers: Provider[], selectedModel = this.selectedModel()) {
    const tmp = this.file + '.' + uid();
    writeFileSync(tmp, JSON.stringify({ providers, selectedModel }), { flag: 'wx', mode: 0o600 });
    renameSync(tmp, this.file);
    this.providers = providers;
  }
  get selectedProfile(): string {
    const preferred=this.selectedModel();
    const available=this.profiles.filter(profileAvailable);
    return (available.find(p=>preferred && p.provider===preferred.provider && p.model===preferred.model) ?? available[0])?.id ?? '';
  }
  selectModel(id:string) {
    const selected=this.profiles.find(p=>p.id===id && profileAvailable(p));
    check(selected,'not_ready');
    // Selection is global metadata only. Preserve the newest provider data on
    // disk even if a second window configured other providers meanwhile.
    const providers=this.readSettings()?.providers ?? this.providers;
    const owner=providers.find(p=>p.id===selected.provider);
    check(owner && owner.enabled!==false && (owner.vendor==='compatible'||owner.sealed) &&
      owner.models.some(m=>m.id===selected.id&&m.model===selected.model),'scope_changed');
    this.save(providers,{provider:selected.provider,model:selected.model});
  }
  get profiles(): Profile[] {
    return this.providers.flatMap(p => p.models.map(row=>{
      const catalog=this.catalog.lookup(p.vendor,p.endpoint,row.model);
      return {...row,provider:p.id,providerEnabled:p.enabled!==false,vendor:p.vendor,endpoint:p.endpoint,keyed:!!p.sealed,catalog,
        visionOverride:row.vision,vision:row.vision??row.detectedVision??catalog?.vision??true};
    }));
  }
  private secret(p: Provider) {
    if (!p.sealed) return '';
    check(secureStorage(), 'denied');
    const data = JSON.parse(safeStorage.decryptString(Buffer.from(p.sealed, 'base64')));
    check(data.endpoint === apiURL(p.endpoint) && data.vendor === p.vendor && data.id === p.id, 'denied');
    // The previous format bound one model instead of a directory.
    const models = data.models ?? [data.model];
    check(Array.isArray(models) && models.length === p.models.length &&
      p.models.every((m, i) => m.model === models[i]) && typeof data.secret === 'string', 'denied');
    return data.secret as string;
  }
  credential(profile: Profile) {
    const p = (this.readSettings()?.providers ?? this.providers).find(e => e.id === profile.provider);
    check(p && p.enabled !== false && p.endpoint === profile.endpoint && p.vendor === profile.vendor &&
      p.models.some(m => m.id === profile.id && m.model === profile.model), 'scope_changed');
    return this.secret(p);
  }
  private async importKey() {
    const { filePaths } = await dialog.showOpenDialog(this.win, {
      properties: ['openFile'],
      filters: [{ name: 'API key', extensions: ['txt', 'key'] }],
    });
    if (!filePaths.length) return;
    const file = filePaths[0];
    check(/^[a-z]:\\/i.test(file), 'denied');
    const st = await lstat(file);
    check(st.isFile() && !st.isSymbolicLink() && st.nlink === 1 && st.size <= 4096 && (await realpath(file)) === file, 'denied');
    return (await readFile(file, 'utf8')).trim();
  }
  async edit(r: SettingsRequest) {
    // Preserve changes made from another editor window, including provider switches.
    this.providers = this.readSettings()?.providers ?? this.providers;
    const original = this.providers;
    if (r.type === 'setProviderEnabled') {
      check(typeof r.enabled === 'boolean', 'bad_args');
      check(original.some(p => p.id === r.id), 'not_found');
      this.save(original.map(p => p.id === r.id ? { ...p, enabled: r.enabled } : p));
      return;
    }
    if (r.type === 'remove') {
      check(original.some(p => p.id === r.id), 'not_found');
      this.save(original.filter(p => p.id !== r.id));
      return;
    }
    const draft = r.provider;
    const { vendor, endpoint: address, key, keyFile, clearKey } = draft;
    check(typeof vendor === 'string' && (vendor === 'compatible' || own(endpoints, vendor)) && typeof address === 'string' &&
      (key === undefined || typeof key === 'string'), 'bad_args');
    const old = original.find(p => p.id === draft.id);
    check(draft.id === undefined || old?.vendor === vendor, 'scope_changed');
    // An empty directory normally triggers discovery during save.
    if (old?.enabled === false) check(r.type === 'configure' && r.models.length > 0, 'not_ready');
    const endpoint = apiURL(old?.endpoint === address ? address : endpointFor(vendor, address));
    const sameAddress = old?.endpoint === endpoint;
    const reuseKey = old?.sealed && !key && !keyFile && !clearKey;
    check(!reuseKey || sameAddress, 'scope_changed');
    const secret = keyFile ? await this.importKey() : reuseKey ? this.secret(old) : key?.trim() ?? '';
    check(secret !== undefined, 'cancelled');
    check(/^[\x21-\x7e]{1,4096}$/.test(secret) || (!secret && vendor === 'compatible' && !keyFile), 'bad_args');
    check(!secret || !endpoint.includes(secret), 'sensitive');
    const discover=async()=> (await discoverModels(vendor,endpoint,secret)).map(({vision,...row})=>({
      ...row,detectedVision:vision,catalog:this.catalog.lookup(vendor,endpoint,row.model)
    }));
    if (r.type === 'discover') return discover();
    check(!secret || secureStorage(), 'denied');
    check(old || original.length < 16, 'limit');
    check(Array.isArray(r.models) && r.models.length <= modelLimit, 'bad_args');
    const entries:ModelEntry[] = r.models.length ? r.models : await discover();
    // Changes to destination or credential must not resume a previous conversation's authority.
    const keepIds = sameAddress && (reuseKey || (!old?.sealed && !secret));
    const previous = new Map(keepIds ? old.models.map(m => [m.model, m.id]) : []);
    const seen = new Set<string>();
    function normalize(values: Effort[] | undefined, allowed: readonly Effort[]) {
      if (values === undefined) return;
      check(Array.isArray(values) && values.length <= levels.length &&
        values.every(level => allowed.includes(level)), 'bad_args');
      return levels.filter(level => values.includes(level));
    }
    const models = entries.map(row => {
      const {model,name,vision,efforts,thinking,effortOverride}=row;
      check(typeof model === 'string' && modelId.test(model) && !seen.has(model), 'bad_args');
      seen.add(model);
      check(name === undefined || (typeof name === 'string' && name.length <= 100 && name === clean(name)), 'bad_args');
      check(vision === undefined || typeof vision === 'boolean', 'bad_args');
      const {detectedVision,detectedTools,toolsOverride,defaultEffort}=row;
      for(const flag of [detectedVision,detectedTools,toolsOverride])check(flag===undefined||typeof flag==='boolean','bad_args');
      check(defaultEffort===undefined||efforts?.includes(defaultEffort),'bad_args');
      noSecrets(model);
      noSecrets(name ?? '');
      check(!secret || (!model.includes(secret) && !name?.includes(secret)), 'sensitive');
      const controls = { efforts: normalize(efforts, levels), thinking: cleanControl(thinking, vendor) };
      check(thinking === undefined || controls.thinking !== undefined, 'bad_args');
      if (controls.efforts?.includes('thinking')) {
        check((vendor === 'deepseek' || typeof controls.thinking === 'string') &&
          controls.efforts.every(v => v === 'none' || v === 'thinking'), 'bad_args');
      }
      if (typeof controls.thinking === 'object')
        check(controls.efforts?.every(v => v === 'none' || v === 'high' || v === 'max'), 'bad_args');
      const allowed = switchOverride(vendor, effortOverride) ? ['none','thinking'] as const : manualLevels(vendor, controls);
      return { id: previous.get(model) ?? uid(), model, name: name?.trim() || undefined, vision,
        detectedVision,detectedTools,toolsOverride,defaultEffort,
        ...checkedBudget({...row,catalog:this.catalog.lookup(vendor,endpoint,model),model,vendor,endpoint}), ...controls,
        effortOverride: normalize(effortOverride, allowed) };
    });
    const id = old?.id ?? uid();
    const sealed = secret ? safeStorage.encryptString(JSON.stringify({
      id, endpoint, vendor, models: models.map(m => m.model), secret,
    })).toString('base64') : undefined;
    const next = { id, vendor, endpoint, models, sealed, enabled: old?.enabled ?? true };
    check(original === this.providers, 'concurrent');
    this.save(old ? original.map(p => p === old ? next : p) : [...original, next]);
  }
}
