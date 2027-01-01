import { ProjectConnection as Connection, type OpenOptions } from '../application/capabilities';
import { nodeConnection } from '../hosts/application/nodeConnection';
import { nativeWorkspace } from '../workspace';

// Command-line and external protocol entry points share the native provider.
// Only the trusted launcher can select a different host.
export const ProjectConnection=Object.freeze({
  open:(options:OpenOptions)=>Connection.open(options,nodeConnection(nativeWorkspace)),
});
