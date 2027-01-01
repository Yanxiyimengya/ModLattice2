import {failure} from '../../../i18n';
import {maxAssetBytes,validDimensions} from '../../../texture';

// Decode on demand for preview. Packaging only walks the pixel stream and
// checks the original buffer. TGA storage orientation never changes on disk.
export function readTga(data:Uint8Array,preview=false) {
  const invalid=():never=>{throw failure('native.badTga')};
  if (data.length<18 || data.length>maxAssetBytes) invalid();
  const u16=(i:number)=>data[i]|data[i+1]<<8;
  const type=data[2],base=type&7,packed=!!(type&8),indexed=base===1,gray=base===3;
  const first=u16(3),count=u16(5),depth=data[16],bits=indexed?data[7]:depth;
  const width=u16(12),height=u16(14),flags=data[17];
  if (![1,2,3,9,10,11].includes(type) || flags&0xc0 || !validDimensions({width,height}) ||
      data[1]!==Number(indexed) || indexed && (!count || ![8,16].includes(depth)) ||
      !(gray?[8,16]:[15,16,24,32]).includes(bits)) invalid();
  const channels=gray?depth===8?1:2:bits===32 || bits===16 && !!(flags&15)?4:3;
  const stride=Math.ceil(depth/8),pixelBytes=Math.ceil(bits/8),map=18+data[0];
  const total=width*height;
  let offset=map+(indexed?count*pixelBytes:0);
  if (offset>data.length || !packed && offset+total*stride>data.length) invalid();
  const pixels=preview?new Uint8Array(total*4):undefined;
  function emit(at:number,n:number) {
    if (indexed) {
      const code=(stride===1?data[at]:u16(at))-first;
      if (code<0 || code>=count) invalid();
      at=map+code*pixelBytes;
    }
    if (!pixels) return;
    const x=n%width,y=Math.floor(n/width);
    const i=((flags&0x20?y:height-1-y)*width+(flags&0x10?width-1-x:x))*4;
    if (gray) {
      pixels[i]=pixels[i+1]=pixels[i+2]=data[at];
      pixels[i+3]=depth===16?data[at+1]:255;
    } else if (bits===15 || bits===16) {
      const v=u16(at);
      for (let j=0;j<3;j++) pixels[i+j]=Math.round(255*((v>>(10-j*5))&31)/31);
      pixels[i+3]=channels===4 && !(v&0x8000)?0:255;
    } else {
      pixels[i]=data[at+2];
      pixels[i+1]=data[at+1];
      pixels[i+2]=data[at];
      pixels[i+3]=bits===32?data[at+3]:255;
    }
  }
  for(let n=0;n<total;) {
    if (offset>=data.length) invalid();
    const packet=packed?data[offset++]:0;
    const run=packed?(packet&127)+1:total,repeat=!!(packet&128);
    const end=offset+(repeat?1:run)*stride;
    if (n+run>total || end>data.length) invalid();
    if (pixels || indexed) for(let j=0;j<run;j++) emit(offset+(repeat?0:j*stride),n+j);
    n+=run;
    offset=end;
  }
  return {width,height,channels,pixels};
}
