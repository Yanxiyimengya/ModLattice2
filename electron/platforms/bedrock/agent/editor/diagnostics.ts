import {Fault,clean,object,safeResult,type Code,type Dict} from '../../../../agent/core/data';

// Send a bounded diagnostic, never an arbitrary exception or an unchecked file.
export function feedbackFault(code:Code,text:string):never {
  const message=clean(text).replace(/\s+/g,' ').trim().slice(0,560);
  if (!message || /(?:[a-z]:[\\/]|\\\\|file:\/|\/(?:home|users|tmp|var|etc)\/)/i.test(message)) throw new Fault(code);
  safeResult(message);
  throw new Fault(code,false,message);
}
export function checkJavaProfiles(catalog:{blockedJavaProfiles?:readonly string[]}) {
  const blocked=catalog.blockedJavaProfiles;
  if(blocked?.length)feedbackFault('unsupported','Incompatible Java build profile(s): '+
    blocked.map(l=>'java-'+l).join(', ')+'. Check game, loader, API, contract and runtime versions before creating shared resources.');
}
export function requireVerified(audit:Dict) {
  if (audit.verified!==false) return;
  const d=audit.diagnostics;
  if (object(d) && Array.isArray(d.issues)) {
    const issues=d.issues.filter(object).filter(i=>i.level!=='warning').slice(0,3);
    if (issues.length) feedbackFault('verification_failed',issues.map(i=>
      [i.path,i.pointer,i.line,i.column,i.code,i.message].filter(Boolean).join(' ')).join(' | '));
  }
  if (typeof audit.issue==='string') feedbackFault('verification_failed',audit.issue);
  throw new Fault('verification_failed');
}
