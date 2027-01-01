import { PNG } from 'pngjs';

// A neutral editable 16px tile. Tint depends only on the resource ID.
export function sprite(id:string) {
  const png=new PNG({width:16,height:16});
  const palette=[[126,159,163],[131,149,176],[158,147,179],[164,151,125],[128,165,148],[171,141,141]];
  const key=Array.from(id).reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0);
  const color=palette[key%palette.length];
  for(let y=2;y<14;y++)for(let x=2;x<14;x++){
    const edge=Math.min(x,y,15-x,15-y);
    if(edge===2&&(x===2||x===13)&&(y===2||y===13))continue;
    const light=edge===2?-78:x===3||y===3?55:x===12||y===12?-36:0;
    const offset=(y*16+x)*4;
    for(let i=0;i<3;i++)png.data[offset+i]=color[i]+light;
    png.data[offset+3]=255;
  }
  return PNG.sync.write(png);
}
