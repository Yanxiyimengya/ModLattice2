import * as T from 'three';
import type {EnvironmentFrame} from './environmentFrame';
import {waterFrame} from './water';
import {tilesAcross,tileSize} from './terrainAtlas';
import {terrainSlots} from './terrainMaterials';
import type {SkyArt} from './worldAssets';

// Keep Three's atlas, alpha testing, face lighting and shadow chunks. All
// environment updates (including animated water) are uniform-only changes.
export class TerrainLighting {
  private u={
    waterColor:{value:new T.Color()},lightColor:{value:new T.Color()},lightDir:{value:new T.Vector3()},
    stillMap:{value:null as T.Texture|null},flowMap:{value:null as T.Texture|null},film:{value:new T.Vector4()},
    blockOrigin:{value:new T.Vector2()},grassTint:{value:new T.Color()},leafTint:{value:new T.Color()},lampColor:{value:new T.Color()},
    mist:{value:new T.Color()},fogRange:{value:new T.Vector4()},grade:{value:new T.Vector2()},
    mer:{value:new T.Vector3()},effect:{value:1},fogMix:{value:1}
  };
  private lava={stillMap:{value:null as T.Texture|null},flowMap:{value:null as T.Texture|null},film:{value:new T.Vector4()}};
  constructor(materials:T.MeshLambertMaterial[]){
    materials.forEach((material,index)=>{
      const lava=index===terrainSlots.lava,liquid=lava||index===terrainSlots.water;
      material.customProgramCacheKey=()=>lava?'world-lava':liquid?'world-water':'world-block';
      material.onBeforeCompile=shader=>{
        Object.assign(shader.uniforms,this.u,lava?this.lava:{});
        const common=`
          varying float vWorldTint;
          flat varying vec2 vTileOrigin;
          varying vec3 vWorldPosition;
          uniform float effect,fogMix;
        `;
        shader.vertexShader=common+'attribute float worldTint; attribute vec4 terrainTile;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          vWorldTint=worldTint;
          vTileOrigin=terrainTile.xy;
          // Preserve the original atlas UVs on the depth pass. In the colour
          // pass a merged rectangle repeats in sprite-local coordinates.
          vMapUv=(uv*${tilesAcross}.0-vTileOrigin)*terrainTile.zw;
          if(worldTint==3.||worldTint==5.)vMapUv=uv;
          vWorldPosition=(modelMatrix*vec4(transformed,1.)).xyz;
        `);
        shader.fragmentShader=common+`
          // Take derivatives before wrapping. Crossing an integer block seam
          // must not request a lower mip or read a neighboring sprite.
          uniform vec2 blockOrigin;
          vec4 terrainSample(sampler2D atlas,vec2 localUv){
            vec2 stepUv=vec2(${tileSize}.0)/vec2(textureSize(atlas,0));
            vec2 point=fract(localUv);
            // Stable quarter-turns break up the repeated grass pattern.
            // The derivative footprint stays continuous through cell borders.
            if(abs(vWorldTint-1.)<.25){
              uvec2 cell=uvec2(mod(floor(vWorldPosition.xz)+blockOrigin,4096.));
              uint seed=cell.x*1664525u+cell.y*1013904223u;
              uint turn=((seed^(seed>>16u))*2246822519u)>>30u;
              if((turn&1u)!=0u)point=vec2(point.y,1.-point.x);
              if(turn>=2u)point=1.-point;
            }
            vec2 sampleUv=(vTileOrigin+clamp(point,vec2(.0001),vec2(.9999)))*stepUv;
            return textureGrad(atlas,sampleUv,dFdx(localUv)*stepUv,dFdy(localUv)*stepUv);
          }
          #ifdef WORLD_LIQUID
            uniform sampler2D stillMap,flowMap;
            uniform vec4 film;
          #endif
          uniform vec3 waterColor,lightColor,lightDir,grassTint,leafTint,lampColor,mer,mist;
          uniform vec2 grade;
          uniform vec4 fogRange;
        `+shader.fragmentShader.replace('#include <map_fragment>',`
          #ifdef WORLD_LIQUID
            // Sample a single frame of the vertical strip without mip bleed.
            if(film.y==0.){
              diffuseColor*=terrainSample(map,vMapUv);
            }else{
              vec4 texel=vec4(1.);
              vec2 uvWater=clamp(vMapUv,0.,.99999);
              if(vWorldTint>4.5&&film.w>0.)
                texel=texture2D(flowMap,vec2(uvWater.x,(film.z+uvWater.y)/film.w));
              else if(film.y>0.)
                texel=texture2D(stillMap,vec2(uvWater.x,(film.x+uvWater.y)/film.y));
              #ifdef WORLD_LAVA
                diffuseColor*=vec4(texel.rgb,1.);
              #else
                diffuseColor*=vec4(waterColor,1.)*texel;
              #endif
            }
          #else
            diffuseColor*=terrainSample(map,vMapUv);
          #endif
        `).replace('#include <color_fragment>',`
          #include <color_fragment>
          if(abs(vWorldTint-1.)<.25)diffuseColor.rgb*=mix(vec3(1.),grassTint,effect);
          if(abs(vWorldTint-2.)<.25)diffuseColor.rgb*=mix(vec3(1.),leafTint,effect);
        `).replace('#include <opaque_fragment>',`
          #ifdef WORLD_LAVA
            outgoingLight=max(outgoingLight,diffuseColor.rgb);
          #endif
          vec3 toEye=cameraPosition-vWorldPosition;
          #ifndef WORLD_LIQUID
            vec3 eye=normalize(toEye);
            vec3 n=inverseTransformDirection(normal,viewMatrix);
            float shine=pow(max(0.,dot(reflect(-eye,n),lightDir)),mix(100.,5.,mer.z));
            outgoingLight+=effect*(diffuseColor.rgb*mer.y+mix(vec3(1.),diffuseColor.rgb,mer.x)
              *lightColor*shine*(1.-mer.z)*(.08+mer.x));
            if(abs(vWorldTint-4.)<.25)outgoingLight+=lampColor*.68*effect;
          #endif
          float distanceFog=clamp((length(toEye)-fogRange.x)/fogRange.y,0.,1.);
          float edgeFog=smoothstep(fogRange.z,fogRange.w,length(toEye.xz));
          float grey=dot(outgoingLight,vec3(.2126,.7152,.0722));
          vec3 graded=(mix(vec3(grey),outgoingLight,grade.x)-.18)*grade.y+.18;
          outgoingLight=mix(outgoingLight,max(vec3(0.),graded),effect);
          outgoingLight=mix(outgoingLight,mist,fogMix*max(distanceFog,edgeFog));
          #include <opaque_fragment>
        `);
        if(liquid)shader.fragmentShader='#define WORLD_LIQUID\n'+(lava?'#define WORLD_LAVA\n':'')+shader.fragmentShader;
      };
    });
  }
  origin([x,,z]:number[]){
    this.u.blockOrigin.value.set(x%4096,z%4096);
  }
  update(p:EnvironmentFrame,direction:T.Vector3,distance:number,edge:number){
    const u=this.u;
    u.waterColor.value.set(p.water);
    u.lightColor.value.set(p.sun).multiplyScalar(p.sunPower);
    u.lightDir.value.copy(direction);
    u.grassTint.value.copy(tintRatio(p.grass,'#92cb4d'));
    u.leafTint.value.copy(tintRatio(p.foliage,'#6eac44'));
    u.lampColor.value.set(p.emitter);
    u.grade.value.set(p.saturation,p.contrast);
    u.mer.value.set(p.metal,p.emission,p.rough);
    this.fog(p,distance,edge);
  }
  fog(p:Pick<EnvironmentFrame,'near'|'far'|'fixed'|'fog'>,distance:number,edge:number){
    const u=this.u,unit=p.fixed?1:distance;
    u.mist.value.set(p.fog);
    u.fogRange.value.set(p.near*unit,Math.max(.01,(p.far-p.near)*unit),edge*.82,edge);
  }
  waterArt({still,flow,lavaStill,lavaFlow}:SkyArt){
    this.dispose();
    const texture=(image?:HTMLImageElement)=>{
      if(!image)return null;
      const map=new T.Texture(image);
      map.colorSpace=T.SRGBColorSpace;
      map.flipY=false;map.magFilter=map.minFilter=T.NearestFilter;
      map.generateMipmaps=false;map.needsUpdate=true;
      return map;
    };
    this.lava.stillMap.value=texture(lavaStill);
    this.lava.flowMap.value=texture(lavaFlow);
    this.lava.film.value.set(0,lavaStill?lavaStill.height/lavaStill.width:0,0,lavaFlow?lavaFlow.height/lavaFlow.width:0);
    this.u.stillMap.value=texture(still);
    this.u.flowMap.value=texture(flow);
    this.u.film.value.set(0,still?still.height/still.width:0,0,flow?flow.height/flow.width:0);
  }
  tick(now:number,map:number,ortho:number){
    const strip=this.u.film.value;
    strip.x=waterFrame(now,strip.y,2);
    strip.z=waterFrame(now,strip.w,1);
    this.u.effect.value=1-map;
    this.u.fogMix.value=1-ortho;
    const lava=this.lava.film.value;
    lava.x=waterFrame(now,lava.y,2);
    lava.z=waterFrame(now,lava.w,3);
    return strip.y>1||strip.w>1||lava.y>1||lava.w>1;
  }
  dispose(){
    this.lava.stillMap.value?.dispose();this.lava.flowMap.value?.dispose();
    this.u.stillMap.value?.dispose();
    this.u.flowMap.value?.dispose();
  }
}

function tintRatio(color:string,base:string){
  const result=new T.Color(1,1,1);
  if(color){
    const baked=new T.Color(base);
    result.set(color);
    result.r/=baked.r;result.g/=baked.g;result.b/=baked.b;
  }
  return result;
}
