import {reviewBytes} from './budget';
import { canonical, check, fail, noSecrets, object, safeResult, validName, type Json } from './data';
import type { AuthorityHost } from './runtime';
import type { Access, Identity, Permission, Review, Reviewer, Tool } from './protocol';
import { automatic, matchesAccess, type ProjectPermit } from './policy';

export interface Grants {
  localTools?: boolean;
  externalRoot?: string;
  // Task-local read-only media grant, issued only from the explicit user goal.
  assetRoot?: string;
  // A task-scoped handle for selecting material files during execution.
  assetRequest?: string;
  read: boolean;
  permission?: Permission;
  // When supplied, further narrow all registered tools for a single task.
  tools?: readonly string[];
  // Separate allowlists, issued only by the trusted host.
  mcp?: readonly string[];
  endpoints?: readonly string[];
  // Bind the original media scope for resuming a specific execution.
  history?: 'plain' | 'attachments';
  // A host-issued snapshot. No claim or executable callback crosses IPC.
  project?: ProjectPermit;
}
export type Binding = { identity: Identity; generation: string; policy: string };
function grantFingerprint(grants: Grants, host: AuthorityHost) {
  check(grants.permission === undefined || ['readOnly','onDemand','autoReview','full'].includes(grants.permission),'bad_args');
  check(typeof grants.read === 'boolean','denied');
  if(grants.assetRequest!==undefined)check(typeof grants.assetRequest==='string'&&/^[a-f0-9]{64}$/.test(grants.assetRequest)&&
    !grants.assetRoot && !!grants.permission && grants.permission!=='readOnly','denied');
  function list(items: readonly string[] = [], urls = false) {
    check(
      Array.isArray(items) &&
        items.length <= 512 &&
        items.every((v) => (urls ? typeof v === 'string' && v.length <= 256 : validName(v))),
      'denied'
    );
    return [...new Set(items)].sort();
  }
  const project=grants.project;
  if(project) {
    check(project.permission===grants.permission && Object.isFrozen(project) && object(project.binding) &&
      Object.isFrozen(project.binding) && typeof project.effect==='function' && typeof project.allows==='function' &&
      typeof project.check==='function' && typeof project.changesProject==='function','denied');
    // Policy claims are folded into the existing encrypted conversation
    // fingerprint. They cannot mask or introduce a generic grant.
    const reserved=['read','externalRoot','assetRoot','assetRequest','localTools','permission','tools','mcp','endpoints','groupText','groupImages'];
    check(Object.keys(project.binding).every(key=>validName(key)&&!reserved.includes(key)),'denied');
  }
  return host.digest(
    canonical({
      read: grants.read,
      ...project?.binding,
      ...(grants.externalRoot?{externalRoot:grants.externalRoot}:{}),
      ...(grants.assetRoot?{assetRoot:grants.assetRoot}:{}),
      ...(grants.assetRequest?{assetRequest:grants.assetRequest}:{}),
      ...(grants.localTools ? {localTools:true} : {}),
      ...(grants.permission ? { permission: grants.permission } : {}),
      tools: grants.tools === undefined ? null : list(grants.tools),
      mcp: list(grants.mcp),
      endpoints: list(grants.endpoints, true),
      // Preserve the serialized v1 binding of existing encrypted conversations.
      ...(grants.history === 'plain' ? { groupText:true } : {}),
      ...(grants.history ? { groupImages:true } : {}),
    })
  );
}
export interface ApprovalRequest {
  task: string;
  operation: string;
  capability: Review['capability'];
  tool: string;
  target: string;
  details: Json;
}

function validateIdentity(identity: Identity) {
  for (const s of [identity.project, identity.session, identity.actor]) {
    check(typeof s === 'string' && /^[A-Za-z0-9._-]{1,96}$/.test(s), 'denied');
  }
}
// This object resides in the trusted host. It is never exported over renderer IPC.
export class Authority {
  #binding: Binding;
  #grants: Grants;
  #controller = new AbortController();
  #expectedReview?:Pick<ApprovalRequest,'task'|'operation'|'tool'|'target'>;
  readonly #reviewer?: Reviewer;
  readonly #host: AuthorityHost;
  constructor(host: AuthorityHost, identity: Identity, grants: Grants, reviewer?: Reviewer, generation = host.uid()) {
    this.#host = host;
    validateIdentity(identity);
    check(/^[A-Za-z0-9._-]{1,96}$/.test(generation), 'denied');
    this.#binding = { identity: structuredClone(identity), generation, policy: grantFingerprint(grants, this.#host) };
    this.#grants = this.#copy(grants);
    this.#reviewer = reviewer;
  }
  binding(): Binding {
    return structuredClone(this.#binding);
  }
  #copy({project,...grants}: Grants): Grants {
    return {...structuredClone(grants),project};
  }
  get fullAccess() {
    return this.#binding.identity.actor==='editor' && this.#grants.permission==='full';
  }
  get signal() {
    return this.#controller.signal;
  }
  replace(identity: Identity, grants: Grants) {
    validateIdentity(identity);
    const policy=grantFingerprint(grants, this.#host);
    const next=this.#copy(grants);
    this.#expectedReview=undefined;
    const old = this.#controller;
    this.#binding = {
      identity: structuredClone(identity),
      generation: this.#host.uid(),
      policy,
    };
    this.#grants = next;
    this.#controller = new AbortController();
    old.abort('scope_changed');
  }
  check(binding: Binding) {
    const a = this.#binding,
      b = binding;
    check(
      a.generation === b.generation &&
        a.policy === b.policy &&
        a.identity.actor === b.identity.actor &&
        a.identity.project === b.identity.project &&
        a.identity.session === b.identity.session,
      'scope_changed'
    );
  }
  readonly changesProject = (name:string) => this.#grants.project?.changesProject(name)===true;
  allows(access: Access, tool: string): boolean {
    if (!this.#grants.read || !matchesAccess(this.#grants,tool,access)) return false;
    // find_tools only searches the already reduced set of names.
    if (tool !== 'find_tools' && this.#grants.tools && !this.#grants.tools.includes(tool)) return false;
    // matchesAccess already required an explicit domain effect or host-issued name.
    const askAssets=()=>this.#binding.identity.actor==='editor'&&!!this.#grants.assetRequest&&
      this.#grants.permission!=='readOnly';
    if(tool==='external_assets')return access==='read'&&this.#binding.identity.actor==='editor'&&
      (this.#grants.permission==='full'&&!!this.#grants.assetRoot||askAssets());
    if(tool==='external_assets_authorize')return access==='external'&&askAssets();
    if (access === 'read') return true;
    if (this.#grants.permission === 'readOnly') return false;
    if (access==='external') return this.#binding.identity.actor==='editor' && !!this.#grants.externalRoot && tool==='external_audit';
    if (access==='command' || access==='network') return this.#binding.identity.actor==='editor' &&
      !!this.#grants.localTools && (access==='command'?tool==='run_command':tool==='web_fetch'||tool==='web_search');
    if (access==='mcp') return this.#grants.mcp?.includes(tool) === true;
    return this.#grants.project?.allows(this.#binding.identity.actor,access,tool)===true;
  }
  require(binding: Binding, tool: Tool) {
    this.check(binding);
    check(validName(tool.name) && this.allows(tool.access, tool.name), 'denied');
  }
  // Only the host can select a model destination. Sending to that endpoint
  // is part of running the user's message, independent of edit permissions.
  requireEndpoint(binding: Binding, destination: string) {
    this.check(binding);
    check(this.#grants.read && !!destination && this.#grants.endpoints?.includes(destination), 'denied');
    noSecrets(destination);
  }
  // Trusted host-only constraint for an explicitly deferred material review
  // when the same clean document is reopened. The old approval is never reused.
  expectNextReview(expected:Pick<ApprovalRequest,'task'|'operation'|'tool'|'target'>){
    check(!this.#expectedReview&&this.#binding.identity.actor==='editor'&&
      validName(expected.tool)&&
      typeof expected.task==='string'&&!!expected.task&&typeof expected.operation==='string'&&!!expected.operation&&
      typeof expected.target==='string'&&expected.target.length>0&&expected.target.length<=256,'denied');
    this.#expectedReview=structuredClone(expected);
  }
  async review(
    binding: Binding,
    req: ApprovalRequest,
    signal: AbortSignal,
    ms: number,
    notify: (decision: 'asked' | 'approve' | 'deny' | 'later', id: string, hash: string) => void
  ) {
    this.check(binding);
    const deferred=this.#expectedReview;
    if(deferred)check(req.task===deferred.task&&req.operation===deferred.operation&&req.tool===deferred.tool&&req.target===deferred.target,'scope_changed');
    if (req.capability === 'plan') {
      check(this.#grants.read && req.tool === 'make_plan' && req.target === 'plan','denied');
    } else check(this.allows(req.capability, req.tool), 'denied');
    if (req.capability==='external'){
      if(req.tool==='external_assets_authorize')check(object(req.details)&&req.details.assetRequest===this.#grants.assetRequest&&
        req.details.folder===req.target&&req.details.readOnly===true&&object(req.details.request)&&
        typeof req.details.request.directory==='string'&&req.details.request.directory.length<=520&&
        (req.target===req.details.request.directory||req.details.request.directory.length>256&&
          req.target===req.details.request.directory.split(/[\\/]/).at(-1)),'denied');
      else check(object(req.details)&&req.details.grant===this.#grants.externalRoot&&req.details.folder===req.target,'denied');
    }
    this.#grants.project?.check(binding.identity.actor,req);
    check(req.target.length > 0 && req.target.length <= 256, 'denied');
    noSecrets(req.target);
    const details = safeResult(req.details, reviewBytes);
    if (!deferred && binding.identity.actor==='editor' && automatic(this.#grants,{...req,details})) {
      check(!signal.aborted, 'interrupted');
      const expires = this.#host.now() + ms;
      notify('approve', req.operation, this.#host.digest(canonical({ ...req, details })));
      return expires;
    }
    check(this.#reviewer, 'denied');
    const id = this.#host.uid(),
      expiresAt = this.#host.now() + ms;
    const fingerprint = this.#host.digest(
      canonical({
        ...req,
        details,
        id,
        expiresAt,
        generation: binding.generation,
        policy: binding.policy,
        identity: { ...binding.identity },
      })
    );
    const review = { ...req, details, id, expiresAt, identity: binding.identity, fingerprint };
    notify('asked', id, fingerprint);
    this.check(binding);
    check(!signal.aborted, 'interrupted');
    const result = await this.#reviewer(structuredClone(review), signal);
    this.check(binding);
    check(!signal.aborted && this.#host.now() < expiresAt, 'interrupted');
    const choice =
      result?.id === id &&
      result.fingerprint === fingerprint &&
      (result.choice === 'approve' || result.choice === 'later')
        ? result.choice
        : 'deny';
    if(deferred)this.#expectedReview=undefined;
    notify(choice, id, fingerprint);
    if (choice === 'later') fail('consent_pending');
    check(choice === 'approve', 'denied');
    return expiresAt;
  }
}
