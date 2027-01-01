import {displayList,sliceAxis,type Layer,type Sprite} from '../../../electron/design2d/scene';
import {pixelWidth,drawPixels} from '../../../electron/design2d/pixelFont';

const variants=new WeakMap<Sprite,Map<string,HTMLCanvasElement>>();
function tinted(sprite:Sprite,mul:number[]){
  const {source,width,height}=sprite;
  if(width*height>1024*1024)return source;
  const key=mul.join(','),cache=variants.get(sprite)??new Map<string,HTMLCanvasElement>();
  const found=cache.get(key);
  if(found)return found;
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d')!;
  ctx.drawImage(source,0,0);
  const pixels=ctx.getImageData(0,0,width,height);
  for(let i=0;i<pixels.data.length;i+=4)for(let j=0;j<3;j++)pixels.data[i+j]*=mul[j];
  ctx.putImageData(pixels,0,0);
  if(cache.size>=4)cache.delete(cache.keys().next().value!);
  cache.set(key,canvas);variants.set(sprite,cache);
  return canvas;
}
export function drawSprite(c:CanvasRenderingContext2D,s:Sprite,art:NonNullable<Layer['artwork']>,w:number,h:number){
  const [x,y]=art.uv??[0,0];
  const [sw,sh]=art.crop??[s.width,s.height];
  if(sw<=0||sh<=0||w<=0||h<=0)return;
  const [bw,bh]=s.base??[sw,sh];
  const source=art.tint?tinted(s,art.tint):s.source;
  const [left,top,right,bottom]=s.border??[0,0,0,0];
  const u=sliceAxis(sw,w,bw,left,right),v=sliceAxis(sh,h,bh,top,bottom);
  if(art.reveal!==undefined){
    c.save();
    const vertical=art.direction==='up'||art.direction==='down';
    const width=vertical?w:w*art.reveal,height=vertical?h*art.reveal:h;
    c.beginPath();c.rect(art.direction==='right'?w-width:0,art.direction==='down'?h-height:0,width,height);c.clip();
  }
  c.imageSmoothingEnabled=!!art.smooth;
  let budget=2048;
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const sx=u.s[i],sy=v.s[j],dx=u.d[i],dy=v.d[j];
    const ax=u.s[i+1]-sx,ay=v.s[j+1]-sy;
    const dw=u.d[i+1]-dx,dh=v.d[j+1]-dy;
    if(dw<=0||dh<=0||ax<=0||ay<=0)continue;
    const tile=art.repeat??art.tiled??s.tiled;
    const tw=tile&&tile!=='y'&&i===1?Math.max(1,ax*bw/sw):dw;
    const th=tile&&tile!=='x'&&j===1?Math.max(1,ay*bh/sh):dh;
    const cells=Math.ceil(dw/tw)*Math.ceil(dh/th);
    if(!tile||cells>budget){
      c.drawImage(source,x+sx,y+sy,ax,ay,dx,dy,dw,dh);
      continue;
    }
    budget-=cells;
    for(let a=0;a<dw;a+=tw)for(let b=0;b<dh;b+=th){
      const pw=Math.min(dw-a,tw),ph=Math.min(dh-b,th);
      c.drawImage(source,x+sx,y+sy,ax*pw/tw,ay*ph/th,dx+a,dy+b,pw,ph);
    }
  }
  if(art.reveal!==undefined)c.restore();
}

export function paint(c:CanvasRenderingContext2D,roots:Layer[],images:ReadonlyMap<string,Sprite>){
  for(const {node:n,alpha,clip} of displayList(roots)){
    if(!alpha)continue;
    c.save();
    const {x,y,width:w,height:h}=n;
    c.globalAlpha*=alpha;
    if(clip){c.beginPath();c.rect(clip.x,clip.y,clip.width,clip.height);c.clip()}
    c.translate(x,y);
    if(n.fill){c.fillStyle=n.fill;c.fillRect(0,0,w,h)}
    let caption=n.text;
    if(n.artwork){
      const img=images.get(n.artwork.key);
      if(img)drawSprite(c,img,n.artwork,w,h);
      else{
        c.fillStyle='#793f69';c.fillRect(0,0,w,h);
        c.strokeStyle='#ffb5da';c.lineWidth=.6;
        c.beginPath();c.moveTo(0,0);c.lineTo(w,h);c.moveTo(w,0);c.lineTo(0,h);c.stroke();
      }
    }
    for(const p of n.parts??[]){
      c.save();c.translate(p.x,p.y);c.globalAlpha*=p.opacity??1;
      if(p.fill){c.fillStyle=p.fill;c.fillRect(0,0,p.width,p.height)}
      const sprite=p.artwork&&images.get(p.artwork.key);
      if(sprite&&p.artwork)drawSprite(c,sprite,p.artwork,p.width,p.height);
      c.restore();
    }
    if(n.placeholder){
      c.fillStyle='#4864848c';c.fillRect(0,0,w,h);
      caption=n.placeholder;
    }
    if(caption&&w>0&&h>0){
      const size=n.fontSize??10,lines=caption.split('\n').slice(0,64);
      c.beginPath();c.rect(0,0,w,h);c.clip();
      c.fillStyle=n.color??'#fff';c.font=size+'px "Segoe UI","Microsoft YaHei",sans-serif';
      c.textBaseline='middle';c.textAlign=n.align??'center';
      const left=c.textAlign==='left'?0:c.textAlign==='right'?w:w/2;
      lines.forEach((line,i)=>{
        if(n.pixelFont){
          const scale=size/10;
          const origin=c.textAlign==='left'?0:c.textAlign==='right'?w/scale-pixelWidth(line)-1:(w/scale-pixelWidth(line))/2;
          const px=Math.floor(origin),py=Math.floor(h/scale/2+(i-(lines.length-1)/2)*10-3.5);
          c.save();c.scale(scale,scale);
          if(n.shadow){c.save();c.fillStyle='#16161ac0';drawPixels(c,line,px+1,py+1);c.restore()}
          drawPixels(c,line,px,py);c.restore();
          return;
        }
        const y=h/2+(i-(lines.length-1)/2)*size*1.2;
        if(n.shadow){
          c.save();c.fillStyle='#101013e0';c.fillText(line.slice(0,1024),left+1,y+1);c.restore();
        }
        c.fillText(line.slice(0,1024),left,y);
      });
    }
    c.restore();
  }
}

export function renderBitmap(width:number,height:number,roots:Layer[],images:ReadonlyMap<string,Sprite>,scale:number,background?:string){
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
  const c=canvas.getContext('2d')!;
  c.scale(canvas.width/width,canvas.height/height);
  if(background){c.fillStyle=background;c.fillRect(0,0,width,height)}
  paint(c,roots,images);
  return canvas;
}
