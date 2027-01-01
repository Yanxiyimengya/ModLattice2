import { PNG } from 'pngjs';
import type { Desktop, DiskFile } from '../../../api';
import { conflict } from '../../../changes';
import { digest, projectFile, readBytes, writeDisk } from '../../../files';
import { failure } from '../../../i18n';
import { headerChannels, maxAssetBytes, maxEdge, pngSize, validDimensions } from '../../../texture';
import { checkPng } from '../schema';
import type { EditorContext } from './editorContext';

// Canvas readback loses RGB under transparent and low-alpha pixels. Keep a
// straight RGBA buffer until the PNG is encoded, including untouched pixels.
function snapshot(bytes:Buffer, hash:string):DiskFile {
  return {kind:'png', content:'data:image/png;base64,' + bytes.toString('base64'), hash,
    dimensions:pngSize(bytes), bytes:bytes.length, sourceChannels:headerChannels(bytes)};
}

export function pixelOperations(context:EditorContext):Pick<Desktop,'readPixels'|'savePixels'> {
  async function source(id:string, path:string) {
    if (!/\.png$/i.test(path) || /^(?:Sources|\.modlattice)\//i.test(path)) throw failure('errors.extension');
    const file = await projectFile(context.root(id), path);
    const bytes = await readBytes(file, maxAssetBytes);
    context.root(id);
    const hash = digest(bytes);
    if (context.owner && context.owner.hash(path) !== hash) throw conflict();
    return { file, bytes, hash };
  }

  function dimensions(bytes:Buffer) {
    const size = pngSize(bytes);
    if (!validDimensions(size)) throw failure('errors.sourceSize',{maxEdge});
    // Avoid silently dropping animation frames or truncating 16-bit channels.
    if (bytes[24] > 8) throw failure('errors.pixelFormat');
    for (let pos=33; pos+12<=bytes.length; pos+=bytes.readUInt32BE(pos)+12) {
      if (bytes.toString('ascii',pos+4,pos+8)==='acTL') throw failure('errors.pixelFormat');
    }
    return size;
  }

  return {
    readPixels: (id,path) => context.serialized(async () => {
      const {bytes,hash} = await source(id,path);
      dimensions(bytes);
      try {
        const {data} = checkPng(bytes,path);
        return {disk:snapshot(bytes,hash), rgba:new Uint8Array(data)};
      } catch { throw failure('errors.png'); }
    }),
    savePixels: (id,path,expected,rgba) => context.serialized(async () => {
      const {file,bytes,hash} = await source(id,path);
      if (hash !== expected) return null;
      const size = dimensions(bytes);
      if (!(rgba instanceof Uint8Array) || rgba.length !== size.width*size.height*4) throw failure('errors.png');
      const png = new PNG({...size, fill:false});
      png.data = Buffer.from(rgba.buffer,rgba.byteOffset,rgba.byteLength);
      const data = PNG.sync.write(png,{filterType:0,deflateLevel:6,deflateStrategy:0});
      if (data.byteLength > maxAssetBytes) throw failure('errors.largeFile');
      const result = await writeDisk(file,data,hash);
      if (result.status === 'changed') return null;
      context.invalidate(path);
      return snapshot(data,result.hash);
    }),
  };
}
