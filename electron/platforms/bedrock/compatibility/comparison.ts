import {failure} from '../../../i18n';
import {release,versions} from './target';
import type {PackCheck,PackageRequest} from './report';

type Checker=(session:string,version:string,review:true,output:PackageRequest)=>Promise<PackCheck>;

// Each row runs the actual offline build on the saved sources. Process one
// archive at a time, bound the target set and never expose package bytes.
export async function comparePackages(
  check:Checker,session:string,targets:readonly string[],output:PackageRequest,
  guard:()=>void,progress?:(row:PackCheck)=>void,
) {
  if (!Array.isArray(targets) || targets.length<2 || targets.length>versions.length ||
      new Set(targets).size!==targets.length || targets.some(t=>typeof t!=='string'||!release(t)))
    throw failure('native.compareTargets');
  let basis:string|undefined;
  const rows:PackCheck[]=[];
  for (const version of targets) {
    guard();
    const row=await check(session,version,true,output);
    guard();
    if (!row.basis || row.target!==version || basis && basis!==row.basis)
      throw failure('native.outputChanged');
    basis=row.basis;
    rows.push(row);
    progress?.(row);
  }
  return rows;
}
