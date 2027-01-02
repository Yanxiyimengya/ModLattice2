import type {Loader} from './itemTargets';
import {resourceIds,resourceKind} from './scriptResources';

const maxArgs:Record<string,number>={
  registerKeyBinding:1,registerMessage:1,isKeyDown:1,getKeyName:1,showActionBar:1,sendToPlayer:3,sendToServer:2,getButtonState:1,getMovementVector:0,
  registerCommand:2,registerEnum:2,getImpactedBlocks:0,setImpactedBlocks:1,getBlockHit:0,getEntityHit:0,
  playAnimation:1,spawnItem:2,spawnEntity:2,spawnParticle:2,getPlayers:1,getComponents:0,getEntities:1,
  getBlockStandingOn:0,getTopmostBlock:2,addEffect:3,applyDamage:2,teleport:2,tryTeleport:2,playSound:3,setOnFire:1,shoot:1,subscribe:1,waitTicks:1,runJob:1,clearJob:1,show:1};
export function argumentLimit(owner:string,key:string){
  if(owner==='BlockEntities'||owner==='Machine')return 1;
  if(owner==='BlockStorage')return key==='setData'||key==='swapSlots'?2:1;
  if(owner==='PlayerButtonInputAfterEventSignal'&&key==='subscribe')return 2;
  if(owner==='Player'&&key==='playSound')return 2;
  return Object.hasOwn(maxArgs,key)?maxArgs[key]:undefined;
}

const words=(value:string)=>value.split(' ');
const dynamic='getDynamicProperty getDynamicPropertyIds getDynamicPropertyTotalByteCount setDynamicProperty setDynamicProperties clearDynamicProperties';
export const methods:Record<string,string[]>={
  BlockEntities:['get'],BlockStorage:words('getData setData itemId itemCount swapSlots'),
  Machine:words('addEnergy setEnabled'),
  World:words('getPlayers getAllPlayers getEntity getDay getMoonPhase getDifficulty setDifficulty setAbsoluteTime getAbsoluteTime getTimeOfDay setTimeOfDay getDefaultSpawnLocation setDefaultSpawnLocation getDimension sendMessage '+dynamic),
  System:words('run runTimeout runInterval clearRun sendScriptEvent runJob clearJob waitTicks'),
  Dimension:words('getEntities getPlayers getEntitiesAtBlockLocation getBlock getTopmostBlock getBiome getBlockAbove getBlockBelow getSkyLightLevel setWeather getLightLevel isChunkLoaded setBlockType setBlockPermutation spawnEntity spawnItem spawnXp playSound spawnParticle'),
  Block:words('above below north south east west offset center bottomCenter getSkyLightLevel setWaterlogged getLightLevel getRedstonePower getTags hasTag matches getItemStack setType setPermutation'),
  BlockPermutation:words('resolve getAllStates getState withState matches getItemStack getTags hasTag'),
  Entity:words('addTag removeTag hasTag getTags teleport tryTeleport applyDamage addEffect getEffect getEffects removeEffect remove kill getComponent getComponents hasComponent getHeadLocation getRotation setRotation applyKnockback lookAt getAABB getBlockStandingOn getVelocity getViewDirection applyImpulse clearVelocity setOnFire extinguishFire matches '+dynamic),
  Player:words('playAnimation sendMessage addExperience addLevels resetLevel getTotalXp getGameMode setGameMode spawnParticle playSound'),
  ContainerSlot:words('getItem setItem hasItem getLore setLore'),
  Container:words('getSlot getItem setItem addItem clearAll firstEmptySlot firstItem contains find findLast swapItems moveItem transferItem'),
  ItemStack:words('clone getLore setLore isStackableWith matches getTags hasTag '+dynamic),
  EntityHealthComponent:words('setCurrentValue resetToMaxValue resetToMinValue resetToDefaultValue'),
  EntityEquippableComponent:words('getEquipment setEquipment'),
  ScreenDisplay:words('setActionBar setTitle updateSubtitle'),
  Scoreboard:words('getObjective getObjectives addObjective removeObjective'),
  ScoreboardObjective:words('addScore getScore setScore hasParticipant removeParticipant getParticipants getScores'),
  EntityRideableComponent:words('addRider ejectRider ejectRiders getRiders'),
  EntityTypeFamilyComponent:words('getTypeFamilies hasTypeFamily'),
  EntityTameableComponent:['tame'],EntityProjectileComponent:['shoot'],
  ActionFormData:words('title body button divider header label show'),
  MessageFormData:words('title body button1 button2 show'),
  ModalFormData:words('title submitButton dropdown slider toggle textField divider header label show'),
  Promise:words('then catch finally'),
  CustomCommandRegistry:words('registerEnum registerCommand'),
  ExplosionBeforeEvent:words('getImpactedBlocks setImpactedBlocks'),ExplosionAfterEvent:['getImpactedBlocks'],
  ProjectileHitBlockAfterEvent:['getBlockHit'],ProjectileHitEntityAfterEvent:['getEntityHit'],
  InputInfo:words('getButtonState getMovementVector'),
  JavaServer:words('getOnlinePlayer getDimensions registerMessage sendToPlayer'),
  JavaClient:words('registerKeyBinding isKeyDown getKeyName sendToServer showActionBar'),
  JavaSignal:words('subscribe unsubscribe'),
};
export const properties:Record<string,string[]>={
  BlockStorage:['size','machine'],
  Machine:words('inputSlot outputSlot energy capacity progress duration state enabled'),
  World:words('afterEvents beforeEvents scoreboard seed'),
  System:words('afterEvents beforeEvents currentTick isEditorWorld'),
  Dimension:words('id heightRange'),
  Block:words('typeId dimension location x y z isAir isLiquid isValid type permutation'),
  BlockPermutation:['type'],BlockType:['id'],ItemType:['id'],
  Entity:words('typeId id dimension location nameTag isValid isOnGround isInWater isSneaking isSprinting isSwimming isFalling scoreboardIdentity'),
  Player:words('inputInfo name level selectedSlotIndex onScreenDisplay totalXpNeededForNextLevel xpEarnedAtCurrentLevel isFlying'),
  BiomeType:['id'],ContainerSlot:words('amount typeId maxAmount nameTag isStackable type isValid'),
  Container:words('size emptySlotsCount isValid'),
  ItemStack:words('amount typeId maxAmount nameTag isStackable type'),
  EntityInventoryComponent:words('container inventorySize'),
  EntityHealthComponent:words('currentValue effectiveMax effectiveMin defaultValue'),
  Effect:words('typeId duration amplifier'),
  ScoreboardObjective:words('id displayName isValid'),
  ScoreboardIdentity:words('displayName'),
  Component:words('typeId isValid'),EntityComponent:words('entity typeId isValid'),
  EntityItemComponent:['itemStack'],EntityRidingComponent:['entityRidingOn'],EntityScaleComponent:['value'],
  EntityBreathableComponent:words('breathesAir breathesWater totalSupply'),EntityOnFireComponent:['onFireTicksRemaining'],
  EntityIsTamedComponent:words('tamedToPlayer tamedToPlayerId'),EntityTameableComponent:words('isTamed tamedToPlayer tamedToPlayerId'),
  EntityProjectileComponent:['owner'],EntityColorComponent:['value'],EntityRideableComponent:['seatCount'],
  ActionFormResponse:words('canceled cancelationReason selection'),MessageFormResponse:words('canceled cancelationReason selection'),
  ModalFormResponse:words('canceled cancelationReason formValues'),FormResponse:words('canceled cancelationReason'),
  StartupEvent:['customCommandRegistry'],CustomCommandOrigin:words('sourceType sourceEntity sourceBlock initiator'),
  BlockHitInformation:words('block face faceLocation'),EntityHitInformation:['entity'],EntityType:['id'],
  ExplosionBeforeEvent:words('source dimension cancel'),ExplosionAfterEvent:words('source dimension'),
  BlockExplodeAfterEvent:words('block dimension source explodedBlockPermutation'),
  ProjectileHitBlockAfterEvent:words('dimension location hitVector projectile source'),
  ProjectileHitEntityAfterEvent:words('dimension location hitVector projectile source'),
  JavaServer:words('loader currentTick afterEvents'),JavaClient:words('loader currentTick afterEvents'),
  JavaServerMessage:words('id version data player'),JavaClientMessage:words('id version data'),
  JavaKeyInput:words('id pressed'),
};
export const writable:Record<string,string[]>={
  ExplosionBeforeEvent:['cancel'],
  ContainerSlot:['amount','nameTag'],Entity:['nameTag','isSneaking','isSprinting'],Player:['selectedSlotIndex'],ItemStack:['amount','nameTag']
};
export const componentIds:Record<string,string>={
  "Inventory": "inventory",
  "Health": "health",
  "Equippable": "equippable",
  "Hunger": "player.hunger",
  "Saturation": "player.saturation",
  "Movement": "movement",
  "IsBaby": "is_baby",
  "Item": "item",
  "Scale": "scale",
  "IsTamed": "is_tamed",
  "Tameable": "tameable",
  "OnFire": "onfire",
  "Riding": "riding",
  "Rideable": "rideable",
  "Projectile": "projectile",
  "FireImmune": "fire_immune",
  "IsSheared": "is_sheared",
  "IsCharged": "is_charged",
  "IsIgnited": "is_ignited",
  "Breathable": "breathable",
  "Color": "color",
  "TypeFamily": "type_family"
};
for(const key of Object.keys(componentIds)){
  const type='Entity'+key+'Component';
  if(['Movement','Hunger','Saturation'].includes(key)){
    methods[type]=methods.EntityHealthComponent;
    properties[type]=properties.EntityHealthComponent;
  }
  properties[type]=[...properties.EntityComponent,...properties[type]??[]];
}
properties.EntityAttributeComponent=properties.EntityHealthComponent;
methods.EntityAttributeComponent=methods.EntityHealthComponent;
export const components=Object.values(componentIds);
export const enums:Record<string,string[]>={
  EntityDamageCause:words('entityAttack entityExplosion magic fall fire drowning lava projectile fireTick lightning void freezing blockExplosion'),
  EntityComponentTypes:Object.keys(componentIds),
  ButtonState:words('Pressed Released'),InputButton:words('Jump Sneak'),
  CommandPermissionLevel:words('Any GameDirectors Admin Host Owner'),
  CustomCommandParamType:words('BlockType Boolean EntitySelector EntityType Enum Float Integer ItemType Location PlayerSelector String'),
  CustomCommandSource:words('Block Entity NPCDialogue Server'),CustomCommandStatus:words('Success Failure'),
  Direction:words('Up Down North South East West'),PlayerInventoryType:words('Hotbar Inventory'),
  EntitySwingSource:words('Attack Build DropItem Event Interact Mine None ThrowItem UseItem'),
  EntityHealCause:words('Heal Regeneration SelfHeal TotemOfUndying'),
  FormCancelationReason:words('UserBusy UserClosed'),
  EquipmentSlot:words('Chest Feet Head Legs Mainhand Offhand'),
  MoonPhase:words('FullMoon WaningGibbous FirstQuarter WaningCrescent NewMoon WaxingCrescent LastQuarter WaxingGibbous'),
  WeatherType:words('Clear Rain Thunder'),Difficulty:words('Easy Hard Normal Peaceful'),
  GameMode:words('Adventure Creative Spectator Survival'),
};
export const uiImports=words('ActionFormData MessageFormData ModalFormData FormCancelationReason');
export const globals=new Set(['world','system','ItemStack','BlockPermutation',...Object.keys(enums).filter(k=>!uiImports.includes(k))]);
export const guardTypes=new Set(['Entity','Player']);
export const coreExports=[...globals,...guardTypes,'blockEntities'];
export const serverModules=['@modlattice/core','@minecraft/server'];
export const serverModule=(name:string)=>serverModules.includes(name);
export const builtins:Record<string,string[]>={
  Number:['toFixed'],
  String:words('charAt charCodeAt split replace includes indexOf slice startsWith endsWith substring toLowerCase toUpperCase trim'),
  Array:words('push pop splice sort includes indexOf filter map some every find forEach reduce slice join isArray'),
  Map:words('has get set delete clear keys values entries forEach'),Set:words('has add delete clear keys values entries forEach'),
  JSON:['parse','stringify'],Date:['now'],Object:['keys','values'],
  Math:words('random min max cos sin floor ceil round sqrt abs pow trunc sign atan2'),
  console:words('log warn error')
};
export const jsMethods=[...new Set(Object.values(builtins).flat())];
export const allowedMethods=new Set([...Object.values(methods).flat(),...jsMethods,'subscribe','unsubscribe']);
const filter=words('name type families excludeFamilies tags excludeTags excludeTypes excludeNames minLevel maxLevel gameMode excludeGameModes');
const query=[...filter,...words('location volume minDistance maxDistance closest farthest')];
const teleport=words('dimension rotation facingLocation keepVelocity checkForBlocks');
export const options:Record<string,string[]>={
  registerMessage:words('id direction version fields'),registerKeyBinding:words('id label defaultKey'),
  registerCommand:words('name description permissionLevel cheatsRequired mandatoryParameters optionalParameters'),
  textField:words('defaultValue tooltip'),toggle:words('defaultValue tooltip'),
  dropdown:words('defaultValueIndex tooltip'),slider:words('defaultValue valueStep tooltip'),
  getBlockAbove:words('maxDistance includeLiquidBlocks includePassableBlocks'),getBlockBelow:words('maxDistance includeLiquidBlocks includePassableBlocks'),
  getEntities:query,getPlayers:query,matches:filter,teleport,tryTeleport:teleport,
  addEffect:['amplifier','showParticles'],applyDamage:['cause','damagingEntity'],
  playSound:['volume','pitch','location'],setTitle:words('subtitle fadeInDuration stayDuration fadeOutDuration')
};
export const before=words('playerBreakBlock itemUse playerInteractWithBlock playerInteractWithEntity entityHurt playerLeave entityRemove explosion');
export const after=words('worldLoad itemCompleteUse itemUse playerInteractWithBlock playerInteractWithEntity playerPlaceBlock playerBreakBlock playerJoin playerLeave playerSpawn playerDimensionChange playerHotbarSelectedSlotChange playerGameModeChange entitySpawn entityRemove entityHurt entityDie entityHitEntity entityHealthChanged entityHeal entityStartSneaking entityStopSneaking entityLoad playerInventoryItemChange weatherChange effectAdd entityTamed itemStartUse itemStopUse itemReleaseUse leverAction buttonPush playerStartBreakingBlock entityHitBlock playerSwingStart explosion blockExplode projectileHitBlock projectileHitEntity playerButtonInput');
export const events:Record<string,string[]>={
  WorldBeforeEvents:before,WorldAfterEvents:after,SystemBeforeEvents:['shutdown','startup'],SystemAfterEvents:['scriptEventReceive'],
  JavaClientEvents:['keyInput','messageReceive'],JavaServerEvents:['messageReceive']
};
export const fields:Record<string,string[]>={
  playerButtonInput:words('player button newButtonState'),keyInput:properties.JavaKeyInput,messageReceive:properties.JavaClientMessage,
  startup:properties.StartupEvent,explosion:properties.ExplosionAfterEvent,blockExplode:properties.BlockExplodeAfterEvent,
  projectileHitEntity:properties.ProjectileHitEntityAfterEvent,projectileHitBlock:properties.ProjectileHitBlockAfterEvent,
  playerStartBreakingBlock:words('player block dimension face heldItemStack blockPermutation'),
  entityHitBlock:words('blockFace damagingEntity hitBlock hitBlockPermutation'),
  playerSwingStart:words('player heldItemStack swingSource'),
  leverAction:words('block dimension player isPowered'),buttonPush:words('block dimension source'),
  entityHealthChanged:words('entity oldValue newValue'),entityHeal:words('healedEntity healing healSource'),
  entityStartSneaking:['entity'],entityStopSneaking:['entity'],entityLoad:['entity'],
  playerInventoryItemChange:words('player slot itemStack beforeItemStack inventoryType'),
  weatherChange:words('dimension previousWeather newWeather'),effectAdd:words('effect entity'),entityTamed:words('entity tamingEntity'),
  itemStartUse:words('itemStack source useDuration'),itemStopUse:words('itemStack source useDuration'),itemReleaseUse:words('itemStack source useDuration'),
  playerBreakBlock:words('player block dimension itemStack itemStackBeforeBreak itemStackAfterBreak brokenBlockPermutation'),
  playerInteractWithBlock:words('player block dimension itemStack isFirstEvent blockFace faceLocation'),
  playerInteractWithEntity:words('player itemStack target'),
  playerPlaceBlock:words('player block dimension'),itemUse:words('source itemStack'),itemCompleteUse:words('source itemStack'),
  playerSpawn:words('player initialSpawn'),playerJoin:words('playerId playerName'),playerLeave:words('playerId playerName'),
  playerGameModeChange:words('fromGameMode toGameMode player'),
  playerDimensionChange:words('fromDimension fromLocation player toDimension toLocation'),
  playerHotbarSelectedSlotChange:words('player itemStack newSlotSelected previousSlotSelected'),
  entitySpawn:['entity'],entityRemove:words('removedEntityId typeId'),
  entityHurt:words('hurtEntity damage damageSource'),entityDie:words('deadEntity damageSource'),
  entityHitEntity:words('damagingEntity hitEntity'),scriptEventReceive:words('id message'),
  worldLoad:[],shutdown:[]
};
export function eventFields(key:string,phase:'Before'|'After'|'Either'){
  if(!Object.hasOwn(fields,key))return [];
  if(key==='playerLeave'&&phase==='Before')return ['player'];
  if(key==='entityRemove'&&phase==='Before')return ['removedEntity'];
  return fields[key].filter(k=>key!=='playerBreakBlock'||
    (phase==='Before'?['player','block','dimension','itemStack'].includes(k):phase!=='After'||k!=='itemStack'));
}
export const coreTypes=`declare module '@modlattice/core' {
  import type { Block } from '@minecraft/server';
  export { ${[...globals,...guardTypes].join(', ')} } from '@minecraft/server';
  export type { Block, Dimension, Vector3, World, System, EntityQueryOptions, EntityEffectOptions } from '@minecraft/server';
  export interface BlockEntities {
    /** 获取已加载方块的储物组件。普通方块返回 undefined。 */
    get(block: Block): BlockStorage | undefined;
  }
  export const blockEntities: BlockEntities;
  export interface BlockStorage {
    /** 加工机的实时状态与控制。普通储物方块返回 undefined。 */
    readonly machine: Machine | undefined;
    /** 槽位总数，索引从 0 开始。 */
    readonly size: number;
    /** 读取当前实例的持久数据。 */
    getData(key: string): string | number | boolean | undefined;
    /** 设置持久数据，省略值时删除。每个实例最多 8192 UTF-8 字节。 */
    setData(key: string, value?: string | number | boolean): void;
    /** 空槽返回 undefined。 */
    itemId(slot: number): string | undefined;
    /** 空槽返回 0。 */
    itemCount(slot: number): number;
    /** 交换两个完整物品堆，保留物品附加数据。机器槽位固定，不能交换。 */
    swapSlots(first: number, second: number): void;
  }
  export interface Machine {
    /** 输入格，从 0 开始。 */
    readonly inputSlot: number;
    /** 输出格，从 0 开始。 */
    readonly outputSlot: number;
    /** 当前内部能量。 */
    readonly energy: number;
    /** 内部储能上限。 */
    readonly capacity: number;
    /** 当前配方已完成的加工步数。 */
    readonly progress: number;
    /** 当前配方总步数，空闲时为 0。 */
    readonly duration: number;
    /** 空闲、工作、缺能、输出受阻或暂停。 */
    readonly state: 'idle'|'working'|'starved'|'blocked'|'paused';
    readonly enabled: boolean;
    /** 充入非负整数能量，返回实际接收量。 */
    addEnergy(amount: number): number;
    /** 暂停或恢复加工和自动充能，保留进度。 */
    setEnabled(enabled: boolean): void;
  }
}`;
export const javaTypes=`declare module '@modlattice/java' {
  import type { Player, Dimension } from '@minecraft/server';
  export interface JavaSignal<T> {
    subscribe(callback:(event:T)=>void):(event:T)=>void;
    unsubscribe(callback:(event:T)=>void):void;
  }
  export interface JavaKeyBinding {
    id:string;
    label:string;
    /** A keyboard translation key such as key.keyboard.g. */
    defaultKey:string;
  }
  export interface JavaMessageDefinition {
    id:string;
    version:number;
    direction:'clientToServer'|'serverToClient'|'both';
    /** Exact, required flat fields. No extra fields are accepted. */
    fields:{[name:string]:'string'|'boolean'|'integer'|'number'};
  }
  export interface JavaKeyInput { readonly id:string; readonly pressed:boolean }
  export type JavaMessageData = { [field:string]:string|number|boolean };
  export interface JavaClientMessage {
    readonly id:string;
    readonly version:number;
    readonly data:JavaMessageData;
  }
  export interface JavaServerMessage extends JavaClientMessage {
    /** The sending connection's player. Always validate gameplay permissions. */
    readonly player:Player;
  }
  export interface JavaClientEvents {
    /** Press and release, including release when a screen opens. */
    readonly keyInput:JavaSignal<JavaKeyInput>;
    /** Receive a validated server-to-client message. */
    readonly messageReceive:JavaSignal<JavaClientMessage>;
  }
  export interface JavaServerEvents {
    /** Receive a validated client-to-server message from a connected player. */
    readonly messageReceive:JavaSignal<JavaServerMessage>;
  }
  export interface JavaClient {
    readonly loader:'fabric'|'forge'|'neoforge';
    readonly currentTick:number;
    readonly afterEvents:JavaClientEvents;
    /** Declare a remappable control at module top level with a literal object. */
    registerKeyBinding(binding:JavaKeyBinding):void;
    isKeyDown(id:string):boolean;
    getKeyName(id:string):string;
    /** Send a declared message. False if validation or rate limits rejected it. */
    sendToServer(id:string,data:JavaMessageData):boolean;
    showActionBar(text:string):void;
  }
  /** Use in a separate Java script without server imports. */
  export const client:JavaClient;
  export interface JavaServer {
    readonly afterEvents:JavaServerEvents;
    /** Declare a versioned channel for both sides with a top-level literal. */
    registerMessage(definition:JavaMessageDefinition):void;
    /** Send to one connected player. False if rejected locally. */
    sendToPlayer(player:Player,id:string,data:JavaMessageData):boolean;
    /** Active mod loader for this Java build. */
    readonly loader: 'fabric' | 'forge' | 'neoforge';
    /** Current server script tick. */
    readonly currentTick:number;
    /** Find a connected player by name. Offline players return undefined. */
    getOnlinePlayer(name:string):Player | undefined;
    /** List dimensions currently loaded by the server. */
    getDimensions(): Dimension[];
  }
  export const java: JavaServer;
}`;
export const scriptMarker=(text:string)=>/^\/\/ @modlattice (common|java|fabric|forge|neoforge)[ \t]*(?:\r?\n|$)/.exec(text.replace(/^\uFEFF/,''))?.[1];
// Only classify concrete receivers. SDK option bags, generic result types and
// third-party identifiers must not be mistaken for independently callable APIs.
export function bridgeMember(owner:string,key:string):'mapped'|'unmapped'|'literal'|'context' {
  if(key==='runCommand'&&['Dimension','Player','Entity'].includes(owner))return 'literal';
  if(Object.hasOwn(methods,owner)&&methods[owner].includes(key))return 'mapped';
  const event=/^(.+?)(Before|After)Event(Signal)?$/.exec(owner);
  if(event){
    const name=event[1]==='ScriptEventCommandMessage'?'scriptEventReceive':event[1][0].toLowerCase()+event[1].slice(1);
    const phase=event[2]==='Before'?'Before':'After';
    const available=events['World'+phase+'Events'].includes(name)||events['System'+phase+'Events'].includes(name);
    const mapped=event[3]?['subscribe','unsubscribe'].includes(key):eventFields(name,phase).includes(key)||
      key==='cancel'&&before.includes(name)&&phase==='Before'&&!['playerLeave','entityRemove'].includes(name);
    return available&&mapped?'mapped':'unmapped';
  }
  if(key==='constructor')return ['ItemStack','ActionFormData','MessageFormData','ModalFormData'].includes(owner)?'mapped':'unmapped';
  let known=false;
  for(const type of owner==='Player'?['Player','Entity']:[owner]){
    for(const table of [methods,properties,events,enums]){
      if(!Object.hasOwn(table,type))continue;
      known=true;
      if(table[type].includes(key))return 'mapped';
    }
  }
  return known?'unmapped':'context';
}
export function scriptCapabilities(loader?:Loader){
  return {loader:loader??'all',methods,properties,writable,components,componentIds,uiImports,enums,before,after,events,fields,options,
    core:{module:'@modlattice/core',imports:coreExports,resources:resourceIds},imports:[...globals],guardTypes:[...guardTypes],builtins,extension:{module:'@modlattice/java',export:'java',exports:['java','client'],scope:'java only'},
    limits:{steps:500000,perTick:1000000,depth:64,timers:512,subscriptionsPerSignal:128,nativeCalls:'Weighted. Spawning and teleportation cost 4096 steps.'},
    semantics:{
      before:'Synchronous cancellation only. Defer gameplay mutations with system.run. Damage amount is read-only.',
      use:'Main hand attempts, not guaranteed successful use. itemCompleteUse is limited to exported foods.',
      placement:'Fabric reports successful BlockItem writes at tick end if the block remains. Forge and NeoForge use EntityPlaceEvent.',
      explosion:'Before damage, block changes and fire. Filter the original impacted blocks. The initial game event and visual effects may remain.',
      projectile:'After native Projectile.onHit. A discarded projectile may already be invalid. hitVector is the incoming unit vector.',
      keys:'Java client modules are separate from server code. Declare client.registerKeyBinding at top level. Gameplay press/release only.',
      messages:'Declare java.registerMessage on the server. Exact flat data, direction and version. 4096 UTF-8 bytes, 16 messages per player per 20 ticks per direction. Validate gameplay on the server.',
      input:'Jump and Sneak use the last input received at the server tick. Filter by buttons or state.',
      registration:'Register during system.beforeEvents.startup only. Namespaced commands with optional free short name. Restricted synchronous callback, use system.run for writes. Max 8 parameters.',
      changes:'Dimension, slot and game mode changes sampled per tick. Entity spawn/remove include load/unload. Break completion compares block state at end of tick.',
      mapping:'Vanilla Java state and tag names. Plain text messages, simple particles and player main inventory only. Dynamic byte counts approximate JSON size. Script events are local to the server bridge.',
      interactions:'Right-click events are attempts. First interaction is estimated using block position and a five-tick gap. Damage phases and lethal hits depend on the loader.',
      commands:'Keep literal runCommand rules in their own file. Use customCommandRegistry during startup for player commands.',
      modules:'Named local imports use emitted .js paths. Async functions, await, then/catch/finally, waitTicks and cooperative generators. No cycles, eval or arbitrary packages.',
      persistence:'World and entity dynamic properties are scoped by world and mod ID. Item data uses Java custom data and must be written back to the slot.',
      jobs:'One yield per job per tick. 128 jobs, 1024 queued continuations. No async generators or yield*.',
      sampled:'Health, healing, effects, sneak, tame, weather, use and inventory are sampled at tick boundaries. Player leave and entity removal notifications are read-only.',
      ui:'@minecraft/server-ui 2.x action, message and modal forms. Plain text. Client mod required. No external icons. One pending form per player.'}};
}

// Keep lookups small enough for MCP tool results. Resolve exact names, including
// owner-qualified properties and before/after event paths, without fuzzy matches.
type CapabilityValue=string|number|boolean|null|CapabilityValue[]|{[key:string]:CapabilityValue};
export function lookupCapability(query:string,loader?:Loader,module?:string):Record<string,CapabilityValue>{
  const caps=scriptCapabilities(loader);
  const uiOwner=(name:string)=>uiImports.includes(name)||name.endsWith('FormResponse');
  const domain=(name:string)=>['BlockEntities','BlockStorage','Machine'].includes(name)?'@modlattice/core':uiOwner(name)?'@minecraft/server-ui':name.startsWith('Java')?'@modlattice/java':'@minecraft/server';
  const owners=[...new Set([...Object.keys(methods),...Object.keys(properties),...Object.keys(events),...Object.keys(enums)])]
    .filter(name=>!module||module===domain(name)||module==='@modlattice/core'&&domain(name)==='@minecraft/server');
  if(!query&&module==='@minecraft/server-ui')return {module,owners,imports:uiImports,semantics:caps.semantics.ui};
  if(!query&&module==='@modlattice/java')return {module,owners,imports:caps.extension.exports,events:{JavaClientEvents:events.JavaClientEvents,JavaServerEvents:events.JavaServerEvents},limits:[caps.semantics.keys,caps.semantics.messages]};
  if(!query&&module==='@modlattice/core')return {module,owners,imports:coreExports,resources:resourceIds};
  if(!query&&module)return {module,owners,imports:caps.imports,events,components,limits:caps.limits};
  if(!query)return {owners,imports:caps.imports,guardTypes:caps.guardTypes,builtins,uiImports,events,components,extension:caps.extension,semantics:caps.semantics,limits:caps.limits};
  const parts=query.trim().split('.');
  const key=parts.pop()!;
  const builtin=parts.length?parts.join('.'):key;
  if(!module&&Object.hasOwn(builtins,builtin))return {query,supported:!parts.length||builtins[builtin].includes(key),
    name:builtin,methods:builtins[builtin],scope:'JavaScript subset'};
  const aliases:Record<string,string>={blockEntities:'BlockEntities',world:'World',system:'System',java:'JavaServer',client:'JavaClient',
    'client.afterEvents':'JavaClientEvents','java.afterEvents':'JavaServerEvents',
    'world.afterEvents':'WorldAfterEvents','world.beforeEvents':'WorldBeforeEvents',
    'system.afterEvents':'SystemAfterEvents','system.beforeEvents':'SystemBeforeEvents'};
  const owner=(s:string)=>Object.hasOwn(aliases,s)?aliases[s]:s;
  const pick=(table:Record<string,string[]>,s:string)=>Object.hasOwn(table,s)?table[s]:[];
  function describe(name:string){
    const all=name==='Player'?['Player','Entity']:[name];
    return {name,methods:all.flatMap(t=>pick(methods,t)),properties:all.flatMap(t=>pick(properties,t)),
      writable:all.flatMap(t=>pick(writable,t)),events:pick(events,name),values:pick(enums,name)};
  }
  const component=query.replace(/^minecraft:/,'');
  const componentName=Object.keys(componentIds).find(k=>componentIds[k]===component);
  if(componentName&&(!module||serverModule(module)))return {query,supported:true,component:'minecraft:'+component,...describe('Entity'+componentName+'Component')};
  const group=owner(query);
  if(owners.includes(group))return {query,supported:true,...describe(group),module:module??domain(group),scope:group.startsWith('Java')?'java':'bridge'};
  const matches=owners.filter(t=>!parts.length||owner(parts.join('.'))===t).filter(t=>{
    const d=describe(t);
    return [...d.methods,...d.properties,...d.events,...d.values].includes(key);
  });
  const beforeOnly=matches.length===1&&matches[0]==='WorldBeforeEvents';
  const afterOnly=matches.length===1&&matches[0]==='WorldAfterEvents';
  const params=matches.length?pick(options,key).filter(k=>
    (key!=='playSound'||!matches.every(t=>t==='Dimension')||k!=='location')&&
    (key!=='matches'||matches.some(t=>t==='Player'||t==='Entity'))):[];
  const data=key==='messageReceive'&&matches.length===1&&matches[0]==='JavaServerEvents'?properties.JavaServerMessage:matches.length?eventFields(key,beforeOnly?'Before':afterOnly?'After':'Either'):[];
  const kind=resourceKind(key);
  return {query,supported:matches.length>0,owners:matches,...kind&&matches.length?{ids:resourceIds[kind]}:{},
    options:params,fields:data,
    cancellable:matches.includes('WorldBeforeEvents')&&!['playerLeave','entityRemove'].includes(key),writable:matches.some(t=>describe(t).writable.includes(key)),
    module:matches.length&&matches.every(t=>domain(t)===domain(matches[0]))?module??domain(matches[0]):null,
    limits:matches.length&&['keyInput','registerKeyBinding','isKeyDown','getKeyName'].includes(key)?[caps.semantics.keys]:
      matches.length&&['registerMessage','messageReceive','sendToServer','sendToPlayer'].includes(key)?[caps.semantics.messages]:
      matches.length&&key==='playerButtonInput'?[caps.semantics.input]:
      matches.length&&['startup','registerCommand','registerEnum'].includes(key)?[caps.semantics.registration]:
      matches.length&&['explosion','blockExplode','setImpactedBlocks','getImpactedBlocks'].includes(key)?[caps.semantics.explosion]:
      matches.length&&['projectileHitBlock','projectileHitEntity','getBlockHit','getEntityHit'].includes(key)?[caps.semantics.projectile]:
      matches.length&&['playerPlaceBlock','itemUse','itemCompleteUse','entitySpawn','entityRemove','playerBreakBlock','entityHurt'].includes(key)
      ?[caps.semantics.placement,caps.semantics.use,caps.semantics.changes,caps.semantics.before]:null};
}
