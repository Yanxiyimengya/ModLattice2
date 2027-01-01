import * as T from 'three';
import type {FaceMethods} from '../../../electron/platforms/bedrock/world/types';

// The original three slots are stock blocks, animated water and crossed planes.
// Material groups are keyed by render method, never by texture URL.
export const terrainSlots={
  standard:0,water:1,plane:2,
  opaque:3,alpha_test:4,double_sided:4,blend:5,lava:6,
} as const satisfies Record<'standard'|'water'|'lava'|'plane'|FaceMethods[keyof FaceMethods],number>;

// Match the block preview. Only blend mixes fractional alpha; both cutout
// modes discard transparent texels and render the remaining surface two-sided.
export const addonMaterials=()=>[
  new T.MeshLambertMaterial({vertexColors:true,alphaTest:0}),
  new T.MeshLambertMaterial({vertexColors:true,alphaTest:.1,side:T.DoubleSide}),
  new T.MeshLambertMaterial({vertexColors:true,transparent:true,depthWrite:false,alphaTest:1/255}),
  new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}),
];
