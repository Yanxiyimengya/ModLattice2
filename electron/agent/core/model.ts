import { Fault, alive, bytes, check, clean, data, noSecrets, object, validName, type Dict } from './data';
import { replyBytes, streamFrames, toolInputBytes } from './budget';
import type { Call, Model, ModelContext, ModelRequest, Usage } from './protocol';

// Only emit provisional text at word boundaries or complete CJK characters.
// An unfinished ASCII token (including a split credential) stays private.
// Bound the backward search and coalesce long replies into larger chunks.
function releasePoint(text: string, displayed: number) {
  const min = displayed + 6 + Math.floor(displayed / 64);
  for (let i = text.length; i >= Math.max(min, text.length - 32); i--) {
    if (/[\s,!?，。！？；：、\u3400-\u9fff]/u.test(text[i - 1]!)) return i;
  }
  return displayed;
}
export async function collect(
  model: Model,
  request: ModelRequest,
  context: ModelContext,
  delta: (text: string) => void,
  previousIds: Set<string>,
  thinkingDelta?: (text: string) => void,
  monotonic?: () => number
) {
  const calls: Call[] = [];
  let picture: string | undefined;
  let text = '',
    thinking = '',
    thinkingBytes = 0,
    thinkingDisplayed = 0,
    thinkingStarted = 0,
    thinkingEnded = 0,
    thinkingCapped = false,
    outputBytes = 0,
    events = 0,
    ended = false,
    displayed = 0;
  let usage: Usage | undefined;
  for await (const event of model.stream(structuredClone(request), context)) {
    alive(context.signal);
    check(!ended && ++events <= streamFrames, 'protocol');
    if (event.type === 'picture') {
      check(
        !picture && event.image.startsWith('data:image/png;base64,') && event.image.length <= 390000,
        'output_rejected'
      );
      picture = event.image;
    } else if (event.type === 'thinking') {
      check(typeof event.text === 'string', 'protocol');
      const now = monotonic?.() ?? 0;
      if (!thinkingStarted && monotonic) thinkingStarted = now;
      if (monotonic) thinkingEnded = now;
      const cleaned = clean(event.text);
      noSecrets(cleaned);
      if (!thinkingCapped) {
        const chunkBytes = bytes(cleaned);
        if (thinkingBytes + chunkBytes <= 131_072) {
          thinkingBytes += chunkBytes;
          thinking += cleaned;
          const safe = releasePoint(thinking, thinkingDisplayed);
          if (safe > thinkingDisplayed) {
            noSecrets(thinking);
            thinkingDelta?.(thinking.slice(thinkingDisplayed, safe));
            thinkingDisplayed = safe;
          }
        } else {
          thinkingCapped = true;
          thinking += '\n…';
          if (thinking.length > thinkingDisplayed) {
            noSecrets(thinking);
            thinkingDelta?.(thinking.slice(thinkingDisplayed));
            thinkingDisplayed = thinking.length;
          }
        }
      }
    } else if (event.type === 'text') {
      check(typeof event.text === 'string', 'protocol');
      if (thinkingStarted && !thinkingEnded && monotonic) thinkingEnded = monotonic();
      outputBytes += bytes(event.text);
      if(outputBytes>replyBytes)throw new Fault('too_large',false,'model-reply-bytes:'+outputBytes);
      text += clean(event.text);
      const safe = releasePoint(text, displayed);
      if (safe > displayed) {
        noSecrets(text);
        delta(text.slice(displayed, safe));
        displayed = safe;
      }
    } else if (event.type === 'call') {
      if (thinkingStarted && !thinkingEnded && monotonic) thinkingEnded = monotonic();
      const call = event.call;
      check(
        call &&
          typeof call.id === 'string' &&
          /^[\w.:-]{1,128}$/.test(call.id) &&
          !previousIds.has(call.id) &&
          validName(call.name),
        'protocol'
      );
      // The advertised schema set is a context budget, not the registry.
      // Finish validating the stream before resolving any individual tool.
      noSecrets(call.name);
      previousIds.add(call.id);
      let input;
      try{input=data(call.input,toolInputBytes);}
      catch(error){if(error instanceof Fault&&error.code==='too_large')throw new Fault('too_large',false,'model-tool-input-limit:'+call.name);throw error;}
      check(object(input), 'bad_args');
      noSecrets(JSON.stringify(input));
      noSecrets(call.id);
      outputBytes += bytes(JSON.stringify(call));
      if(outputBytes>replyBytes)throw new Fault('too_large',false,'model-reply-bytes:'+outputBytes);
      calls.push({ id: call.id, name: call.name, input: input as Dict });
    } else if (event.type === 'end') {
      ended = true;
      usage = event.usage;
      if (usage) {
        for (const n of [usage.input, usage.output, usage.cached ?? 0])
          check(Number.isSafeInteger(n) && n >= 0, 'protocol');
        usage = {
          input: usage.input,
          output: usage.output,
          ...(usage.cached !== undefined ? { cached: usage.cached } : {}),
        };
      }
    } else check(false, 'protocol');
  }
  alive(context.signal);
  check(ended && (calls.length || text.trim() || picture), 'incomplete');
  noSecrets(thinking);
  if (thinking.length > thinkingDisplayed) thinkingDelta?.(thinking.slice(thinkingDisplayed));
  noSecrets(text);
  if (text.length > displayed) delta(text.slice(displayed));
  const thinkingMs = thinkingStarted && monotonic ? Math.max(0, Math.round((thinkingEnded || monotonic()) - thinkingStarted)) : undefined;
  return {
    text,
    calls,
    usage,
    ...(thinking ? { thinking, ...(thinkingMs !== undefined ? { thinkingMs } : {}) } : {}),
    ...(picture ? { picture } : {}),
  };
}
