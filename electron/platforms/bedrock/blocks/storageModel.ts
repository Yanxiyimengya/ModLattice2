import type {Element,Face} from './projectIcon';

// Each box is unwrapped from a 64 × 64 entity skin. Keep all six faces for
// world navigation as well as the three visible in the inventory projection.
export function containerModel(type:string,texture:string):Element[]|undefined{
  const face=(x:number,y:number,w:number,h:number):Face=>({texture,uv:[x/4,y/4,(x+w)/4,(y+h)/4]});
  if(type==='chest')return [
    {from:[1,0,1],to:[15,10,15],faces:{north:face(14,33,14,10),east:face(28,33,14,10),south:face(42,33,14,10),west:face(0,33,14,10),up:face(14,19,14,14),down:face(28,19,14,14)}},
    {from:[1,10,1],to:[15,14,15],faces:{up:face(14,0,14,14),down:face(28,0,14,14),north:face(14,14,14,4),east:face(28,14,14,4),south:face(42,14,14,4),west:face(0,14,14,4)}},
    {from:[7,8,0],to:[9,12,1],faces:{up:face(1,0,2,1),down:face(3,0,2,1),north:face(1,1,2,4),east:face(3,1,1,4),south:face(4,1,2,4),west:face(0,1,1,4)}},
  ];
  if(type==='shulker_box')return [
    // The lid has cutouts in its lower four pixels. The 8px base sits
    // behind them. Inset the sides slightly to avoid coplanar depth flicker.
    {from:[.001,0,.001],to:[15.999,8,15.999],faces:{north:face(16,44,16,8),east:face(32,44,16,8),south:face(48,44,16,8),west:face(0,44,16,8),down:face(32,28,16,16)}},
    {from:[0,4,0],to:[16,16,16],faces:{up:face(16,0,16,16),north:face(16,16,16,12),east:face(32,16,16,12),south:face(48,16,16,12),west:face(0,16,16,12)}},
  ];
}

