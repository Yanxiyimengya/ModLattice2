import { PlatformRegistry } from './application/platform';
import { nodeWorkspaceHost } from './hosts/application/nodeWorkspace';
import { inspectProject } from './application/nativeProject';
import { bedrockPlatform } from './platforms/bedrock/application';
import { portableContent } from './platforms/bedrock/workspace/portable';
import { javaItems } from './platforms/java/items';
import { javaTarget, type JavaVersion, type Loader } from './application/itemTargets';
import type { ProjectSnapshot } from './kernel';

export const platforms=new PlatformRegistry(bedrockPlatform.id,[bedrockPlatform]);
export const nativeInfo=(root:string,userData:string)=>inspectProject(root,nodeWorkspaceHost(userData,platforms));
export { createWorkbench } from './platforms/bedrock/editor/workspace';
export { scopeEdits } from './platforms/bedrock/workspace/scopes';
export { javaRuntime } from './platforms/java/runtime';

// Output only. Java profiles must never be selected as writable native mounts.
export function itemPublisher() {
  const build=javaItems();
  return (snapshot:ProjectSnapshot,loader:Loader,mc?:JavaVersion)=>
    build(snapshot,loader,()=>portableContent(snapshot,loader,mc&&javaTarget(mc).classic?mc:undefined),false,mc);
}
