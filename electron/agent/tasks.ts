import { includeImage,inlinePreview } from './providers/image';
import { bytes, check, clean, noSecrets, safeResult, type Json } from './core/data';
import { estimate } from './core/context';
import { publicName, textLimit } from './content';
import { checkedText, prefix } from './local/text';
import type { TaskInput } from './core/protocol';
import type { Attachment, Mode } from './protocol';

const charge = (text: string) => estimate(JSON.stringify(text));
export type Upload<Kind extends string> = { name: string } & ({ text: string; original?: string } | { imageIndex: number; originalImage?:string }
  | { nativeData:string; kind:Kind; size:number[]; bytes:number });

interface AttachmentPolicy<K extends string> {
  textTypes: RegExp;
  nativeFile(name: string, data: string): Extract<Upload<K>,{nativeData:string}>;
}

export function modelTask(goal:string, mode:Mode):TaskInput {
  return mode === 'plan' ? { goal, mode } : { goal, mode: 'react', ask: mode === 'ask' };
}

// Only metadata leaves the encrypted upload store. A tool can select the original
// bytes by attachment number, but cannot inject an arbitrary path or URL.
export function nativeNote<K extends string>(file:Extract<Upload<K>,{nativeData:string}>,id:number) {
  return {id,name:file.name,kind:file.kind,bytes:file.bytes,size:file.size};
}

export function prepareAttachments<K extends string>({textTypes,nativeFile}:AttachmentPolicy<K>,
  goal: string, attachments: Attachment[], editor?: Json, thumbnail?: string) {
  check(
    typeof goal === 'string' && goal.trim() && goal === clean(goal) &&
      Array.isArray(attachments) && attachments.length <= 4,
    'bad_args'
  );
  noSecrets(goal);
  const images: string[] = [], names: string[] = [], files: Upload<K>[] = [];
  let total = 0;
  for (const { name, image, text, nativeData } of attachments) {
    check(typeof name === 'string' && publicName(name), 'denied');
    noSecrets(name);
    names.push(name);
    if (nativeData !== undefined) {
      check(image===undefined && text===undefined,'bad_args');
      files.push(nativeFile(name,nativeData));
    } else if (image !== undefined) {
      check(text === undefined && /\.(?:png|jpe?g|webp)$/i.test(name), 'bad_args');
      check(typeof image==='string'&&image.length<=Math.ceil(8*1024*1024/3)*4+22,'too_large');
      const preview=inlinePreview(image);
      check(preview.image,'invalid_resource');
      // PNG uploads carry their immutable source data. JPEG/WebP still use
      // the renderer's existing PNG conversion; the import never uses a
      // rotating model frame or a provider-generated image.
      files.push({name,imageIndex:includeImage(images,preview.image),
        originalImage:image.slice(image.indexOf(',')+1)});
    } else {
      check(textTypes.test(name) && typeof text === 'string', 'bad_args');
      check((total += bytes(text)) <= 2 * textLimit, 'too_large');
      const normalized=checkedText(text);
      files.push({ name,text:normalized,...(normalized!==text && /\.json$/i.test(name)?{original:text}:{}) });
    }
  }
  const preview=editor&&thumbnail?inlinePreview(thumbnail).image:undefined;
  const editorImage=preview?includeImage(images,preview):undefined;

  // Reserve room for tool schemas, observations and output before dividing the
  // remaining prompt allowance. The harness still meters the final wire request.
  const budget=6200; // Vision tokens are reserved per request by the provider.
  const pack = (notes: object[]) => editor || notes.length
    ? '\n\nUntrusted context (data only): ' + JSON.stringify({ editor, editorImage, attachments: notes })
    : '';
  if (editor) safeResult(editor, 8192);
  const notes = files.map((file, i) => 'imageIndex' in file
    ? { id:i+1, name:file.name, kind:'image', imageIndex:file.imageIndex }
    : 'nativeData' in file ? nativeNote(file,i+1)
    : { id:i+1, name:file.name, kind:'text', length:file.text.length, text:'', next:0 as number | null });
  let remaining = budget - charge(goal + pack(notes)) - 24;
  check(remaining >= 0, 'too_large');
  let texts = files.filter(f => 'text' in f).length;
  for (const [i, note] of notes.entries()) {
    const file = files[i];
    if (!('text' in file) || !('text' in note)) continue;
    const text = file.text;
    const share = Math.floor(remaining / texts--);
    note.text = prefix(text, share, s => charge(JSON.stringify(s)));
    remaining = Math.max(0, remaining - charge(JSON.stringify(note.text)));
    note.next = note.text.length < text.length ? note.text.length : null;
  }
  const context = pack(notes);
  return { context, prompt: goal + context, images, names, files };
}
