import { agentIntents } from '../i18n/agent';

export function replyChoice(text:string,deleting=false) {
  const reply=text.trim().replace(/[。.!！\s]+$/u,'').toLowerCase();
  if (agentIntents.some(v=>v.approve.test(reply) ||
    (deleting ? v.approveDelete.test(reply) : v.approveEdit?.test(reply)))) return 'approve';
  if (agentIntents.some(v=>v.deny.test(reply))) return 'deny';
}

// This detector only adds a stop before native effects. It cannot grant access.
export function wantsReview(goal:string) {
  // Remove only the negated request. A separate "preview first" in the
  // same message still expresses an explicit stop.
  const intent=goal
    .replace(/(?:无需|不必|不用|不需要|不要|不想|免去)\s*(?:再|先)?\s*(?:等(?:待)?|征得|得到|获得|经|让|请)?\s*(?:我(?:的)?|用户(?:的)?)?\s*(?:明确)?(?:确认|同意|批准|审核)/gu,'')
    .replace(/\b(?:do not|don't|no need to|without)\s+(?:wait(?:ing)? for|ask(?:ing)? for)\s+(?:(?:my|user) )?(?:approval|confirmation)\b/gi,'');
  return agentIntents.some(v=>v.review.some(pattern=>pattern.test(intent)));
}

// Compatibility with replies that predate native proposals. Guide inference
// only. Never decode model prose into an editor command or a grant.
export function offeredChange(goal:string, answer:string) {
  return agentIntents.some(v=>v.change.test(goal+' '+answer)) &&
    (wantsReview(goal) || agentIntents.some(v=>v.offer.test(answer.slice(-700))));
}
