import type { TargetLike } from '../compatibility/target';
import { msg } from '../../../i18n';
import { DocumentFailure } from '../compatibility/report';
import { location } from './codec';
import { checkTrade } from './diagnostics';

export function validateTradeWrite(value: unknown, target: TargetLike) {
  const findings=checkTrade(value,target);
  const issue = findings.find(i => !i.warning);
  if (issue) throw new DocumentFailure(msg('errors.file',{ path:location(issue.path), reason:issue.message }),
    findings.map(i=>({path:i.path,code:'trade',message:i.message,level:i.warning?'warning':'error'})));
}
