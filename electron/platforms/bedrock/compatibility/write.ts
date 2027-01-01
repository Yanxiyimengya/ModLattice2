import { isObject, read as readField, record, text as stringField } from '../../../serialization/values';
import { componentIssues } from '../components';
import { failure } from '../../../i18n';
import { validateTradeWrite } from '../trade/write';
import { validateRecipe } from '../recipes/diagnostics';
import { assertCompatible, inspectNative } from './inspect';
import { targetContext, type Target } from './target';

// Runs for both source writes and the exact export snapshot, even without an LSP client.
export function validateDocument(kind:string, doc:unknown, target:Target, ids?:Set<string>, engine?:string, path?:string, blocks?:import('./blockStates').StateSource) {
  if (kind==='recipe') return validateRecipe(record(doc),target,ids);
  if (kind==='trade') validateTradeWrite(doc,target);
  if (kind==='entity' && targetContext(target).known) {
    const data = readField(doc,'minecraft:'+kind,'components');
    if (isObject(data)) {
      const issues = componentIssues(kind,data,target,stringField(readField(doc,'format_version'))??'');
      if (issues.length) throw failure('errors.multiple',{issues});
    }
  }
  const findings=inspectNative(kind,doc,target,engine,path,blocks);
  assertCompatible(findings);
  return findings;
}
