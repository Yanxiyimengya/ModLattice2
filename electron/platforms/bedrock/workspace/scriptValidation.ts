import {gameVersion,javaTarget,type JavaVersion} from '../../../application/itemTargets';
import {resourceKind} from '../../../application/scriptResources';
import {resourceIssue} from '../../java/scriptIds';
import {scriptBindings} from './scriptBindings';
import ts from 'typescript';
import {validateRegistration} from './scriptCommands';
import {networkPlan} from './scriptNetwork';
import {serverModule,argumentLimit,methods,properties,writable,components,events,options,eventFields,before,enums,guardTypes,builtins} from '../../../application/scriptApi';

const name=(n:ts.Expression)=>ts.isPropertyAccessExpression(n)?n.name.text:
  ts.isElementAccessExpression(n)&&ts.isStringLiteralLike(n.argumentExpression)?n.argumentExpression.text:'';
const groups=new Set([...Object.keys(properties),...Object.keys(methods),...Object.keys(events),...Object.keys(enums)]);
const list=(o:string,k:string)=>Object.hasOwn(o==='methods'?methods:properties,k)?(o==='methods'?methods:properties)[k]:[];
// Enforce the 1.12/1.13 bindings while TypeScript still knows the receiver.
// User object fields and message payloads may have the same names as game APIs.
const classicPlayer='id name nameTag location dimension typeId isValid isOnGround isInWater isSneaking isSprinting isFalling selectedSlotIndex level addTag getTags hasTag removeTag sendMessage';
const classicMembers:Record<string,string>={
  World:'afterEvents seed getAllPlayers getPlayers sendMessage getDimension getDay getMoonPhase getAbsoluteTime setAbsoluteTime getTimeOfDay setTimeOfDay getDefaultSpawnLocation setDefaultSpawnLocation getDifficulty setDifficulty',
  Dimension:'id heightRange getPlayers getBlock getTopmostBlock isChunkLoaded getSkyLightLevel getLightLevel getBiome setBlockType',
  Block:'typeId type dimension location x y z isAir isLiquid isValid above below north south east west offset center bottomCenter getSkyLightLevel getLightLevel getRedstonePower setType',
  WorldAfterEvents:'worldLoad playerJoin playerSpawn playerLeave',
  System:'currentTick isEditorWorld beforeEvents run runTimeout runInterval runJob clearJob clearRun waitTicks',
  SystemBeforeEvents:'startup shutdown',Player:classicPlayer,Entity:classicPlayer,
  CustomCommandRegistry:'registerCommand',CustomCommandOrigin:'sourceType sourceEntity',
  CommandPermissionLevel:'Any GameDirectors',JavaServer:'loader getOnlinePlayer getDimensions currentTick afterEvents registerMessage sendToPlayer',
  ItemStack:'',BlockPermutation:'',CustomCommandParamType:''
};
export function validateBridge(file:ts.SourceFile,bad:(n:ts.Node,reason:string)=>void,check:ts.TypeChecker,allowCommands=false,
  mc:JavaVersion=gameVersion,scope='common',particles?:ReadonlySet<string>){
  const classic=javaTarget(mc).classic?mc:undefined;
  const {owner,trace,gameObject}=scriptBindings(file,check);
  const guards=new Map<number,string>();
  const classes=new Map<string,ts.ImportSpecifier>();
  let errors=0;
  const network=networkPlan(file,report);
  for(const s of file.statements){
    if(classic&&ts.isImportDeclaration(s)&&ts.isStringLiteral(s.moduleSpecifier)&&s.moduleSpecifier.text==='@minecraft/server-ui'&&!s.importClause?.isTypeOnly)
      report(s,classic+' · @minecraft/server-ui');
    if(!ts.isImportDeclaration(s)||!ts.isStringLiteral(s.moduleSpecifier)||!serverModule(s.moduleSpecifier.text)||s.importClause?.isTypeOnly)continue;
    const names=s.importClause?.namedBindings;
    if(names&&ts.isNamedImports(names))for(const b of names.elements){
      const type=(b.propertyName??b.name).text;
      if(b.isTypeOnly||!guardTypes.has(type))continue;
      classes.set(b.name.text,b);
    }
  }
  function report(n:ts.Node,reason:string){
    if(++errors<=10)bad(n,reason);
  }
  function visit(n:ts.Node){
    if(errors>=10||ts.isTypeNode(n)||ts.isInterfaceDeclaration(n)||ts.isImportDeclaration(n))return;
    if(network.client&&ts.isFunctionLike(n)&&('asteriskToken' in n&&n.asteriskToken||
        ts.canHaveModifiers(n)&&ts.getModifiers(n)?.some(m=>m.kind===ts.SyntaxKind.AsyncKeyword)))
      report(n,'Client callbacks must be synchronous');
    if(ts.isIdentifier(n)&&classes.has(n.text)){
      const symbol=ts.isShorthandPropertyAssignment(n.parent)?check.getShorthandAssignmentValueSymbol(n.parent):check.getSymbolAtLocation(n);
      const b=classes.get(n.text)!;
      if(symbol?.declarations?.includes(b)){
        const type=(b.propertyName??b.name).text;
        const parent=n.parent;
        if(ts.isBinaryExpression(parent)&&parent.operatorToken.kind===ts.SyntaxKind.InstanceOfKeyword&&parent.right===n)
          guards.set(parent.pos,type);
        else report(n,type+' is available only as a type or instanceof guard');
      }
    }
    if(ts.isPropertyAccessExpression(n)||ts.isElementAccessExpression(n)){
      const field=name(n),type=owner(n.expression),base=name(n.expression);
      if(classic&&Object.hasOwn(classicMembers,type)&&!classicMembers[type].split(' ').includes(field))
        report(n,classic+' · '+type+'.'+field);
      if((field==='registerMessage'||field==='registerKeyBinding')&&
        (type==='JavaClient'||type==='JavaServer')&&!(ts.isCallExpression(n.parent)&&n.parent.expression===n))
        report(n,'Call '+field+' directly at module top level');
      const writing=ts.isBinaryExpression(n.parent)&&n.parent.left===n&&
        n.parent.operatorToken.kind>=ts.SyntaxKind.FirstAssignment&&n.parent.operatorToken.kind<=ts.SyntaxKind.LastAssignment||
        ts.isPostfixUnaryExpression(n.parent)||ts.isPrefixUnaryExpression(n.parent)&&
          [ts.SyntaxKind.PlusPlusToken,ts.SyntaxKind.MinusMinusToken].includes(n.parent.operator);
      if(classic&&writing&&(type==='Player'||type==='Entity'))report(n,classic+' · '+type+'.'+field+' (write)');
      const event=/^(.+?)(Before|After)Event$/.exec(type);
      if(event){
        const key=event[1]==='ScriptEventCommandMessage'?'scriptEventReceive':event[1][0].toLowerCase()+event[1].slice(1);
        const cancel=field==='cancel'&&event[2]==='Before'&&before.includes(key)&&!['playerLeave','entityRemove'].includes(key);
        const method=Object.hasOwn(methods,type)&&methods[type].includes(field);
        if(!cancel&&(writing||!method&&!eventFields(key,event[2]==='Before'?'Before':'After').includes(field)))report(n,type+'.'+field);
      }else if(groups.has(type)){
        const inherited=type==='Player'?['Player','Entity']:[type];
        const found=inherited.some(t=>writing?writable[t]?.includes(field):
          (Object.hasOwn(events,t)?events[t]:Object.hasOwn(enums,t)?enums[t]:[...list('methods',t),...list('properties',t)]).includes(field));
        if(!found&&!(allowCommands&&field==='runCommand'&&!writing))report(n,type+'.'+field+(writing?' (write)':''));
      }else if((base==='afterEvents'||base==='beforeEvents')&&
        !Object.entries(events).some(([k,v])=>k.toLowerCase().endsWith(base.toLowerCase())&&v.includes(field)))report(n,base+'.'+field);
    }
    if(ts.isCallExpression(n)){
      const key=name(n.expression);
      const callee=n.expression;
      if((ts.isPropertyAccessExpression(callee)||ts.isElementAccessExpression(callee))&&ts.isIdentifier(callee.expression)){
        const id=callee.expression.text;
        if(['JSON','Date','Object','Math','console','Array'].includes(id)){
          const arrayStatic=id==='Array'&&key!=='isArray';
          if(arrayStatic||!builtins[id].includes(key))report(n,id+'.'+key+' is not supported');
          if(id==='JSON'&&n.arguments.length!==1)report(n,'JSON.'+key+' expects one argument');
        }
      }
      if((key==='getComponent'||key==='hasComponent')&&n.arguments[0]&&ts.isStringLiteralLike(n.arguments[0])&&
        !components.includes(n.arguments[0].text.replace(/^minecraft:/,'')))report(n,'component '+n.arguments[0].text);
      const receiver=ts.isPropertyAccessExpression(callee)||ts.isElementAccessExpression(callee)?owner(callee.expression):'';
      const kind=resourceKind(key);
      if(kind&&(ts.isPropertyAccessExpression(callee)||ts.isElementAccessExpression(callee))&&gameObject(callee.expression)){
        if(classic)report(n,mc+' · '+key);
        const arg=n.arguments[0];
        if(!arg)report(n,key+' requires an ID');
        else trace(arg,x=>{
          if(!ts.isStringLiteralLike(x))return;
          const issue=resourceIssue(kind,x.text,mc,scope==='common',particles);
          if(issue)report(x,issue);
        });
      }
      if(classic&&(receiver==='World'||receiver==='Dimension')&&key==='getPlayers'&&n.arguments.length)report(n,classic+' · getPlayers(filters)');
      if(classic&&receiver==='CustomCommandRegistry'&&key==='registerCommand'&&n.arguments[0]){
        const spec=check.getTypeAtLocation(n.arguments[0]);
        for(const field of ['mandatoryParameters','optionalParameters'])if(spec.getProperty(field))report(n,classic+' · '+field);
      }
      if(key==='registerMessage'||key==='registerKeyBinding')network.register(n,key,receiver);
      if(receiver==='CustomCommandRegistry'&&(key==='registerEnum'||key==='registerCommand'))
        validateRegistration(n,key,check,report);
      const playerSound=key==='playSound'&&receiver==='Player';
      const limit=argumentLimit(receiver,key);
      if(limit!==undefined&&n.arguments.length>limit)report(n,(receiver?receiver+'.':'')+key+' arguments: expected at most '+limit+', got '+n.arguments.length);
      if(Object.hasOwn(options,key)&&(key!== 'matches'||receiver==='Player'||receiver==='Entity')){
        const slot=key==='slider'?3:playerSound||key==='toggle'?1:['textField','dropdown','addEffect','playSound'].includes(key)?2:['getBlockAbove','getBlockBelow','teleport','tryTeleport','applyDamage','setTitle'].includes(key)?1:0;
        const arg=n.arguments[slot];
        if(arg){
          const keys=ts.isObjectLiteralExpression(arg)?arg.properties.map(p=>p.name&&'text' in p.name?String(p.name.text):''):
            check.getPropertiesOfType(check.getNonNullableType(check.getTypeAtLocation(arg))).map(p=>p.name);
          for(const k of keys)if(!options[key].includes(k)||key==='playSound'&&!playerSound&&k==='location')report(arg,key+' option '+k);
        }
      }
    }
    ts.forEachChild(n,visit);
  }
  visit(file);
  return {guards,network};
}
