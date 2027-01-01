import type { Text } from '../i18n';
import type { JsonObject } from '../kernel';

// These are the facts the host can authorize. Archive parsing, role
// vocabulary, supported targets and their validation belong to the adapter.
export interface PackageData {name:string;bytes:Uint8Array}
export type PackageSource = string|PackageData;
export interface ArchiveSelection {hash:string;choice:number}
export interface ArchiveListing {
  hash:string;
  defaultChoice?:number;
  choices:readonly {
    choice:number;
    role:string;
    files:number;
    bytes:number;
    members:readonly {name:string;role:string}[];
  }[];
}

export type OutputRequest = string|Readonly<JsonObject>;
export interface PublicationIssue {
  path:string;
  field:(string|number)[];
  code:string;
  message:Text;
  line?:number;
  column?:number;
  level?:'error'|'warning';
}

// Only common diagnostics are consumed in the application. A platform may
// attach the detailed inventory its editor understands to the same report.
export interface PublicationReport {
  warnings:number;
  issues:PublicationIssue[];
  basis?:string;
}
