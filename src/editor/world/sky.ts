import * as T from 'three';
import type {EnvironmentFrame} from './environmentFrame';
import type {SkyArt} from './worldAssets';

// Render at the far plane using camera rotation only, even while flying.
// Project each celestial sprite onto its tangent plane. Clouds have their own depth.
export class WorldSky {
  private uniforms={
    zenith:{value:new T.Color()},rim:{value:new T.Color()},mist:{value:new T.Color()},lightTint:{value:new T.Color()},
    solar:{value:new T.Vector3()},phase:{value:new T.Vector4()},scattering:{value:1},
    cube:{value:null as T.CubeTexture|null},contribution:{value:new T.Vector4()},
    sunMap:{value:null as T.Texture|null},moonMap:{value:null as T.Texture|null},sprites:{value:new T.Vector3()},
    veil:{value:1},underwater:{value:0}
  };
  readonly mesh=new T.Mesh(new T.BoxGeometry(2,2,2),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,transparent:true,uniforms:this.uniforms,
    vertexShader:`
      varying vec3 direction;
      void main(){
        direction=position;
        vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=clip.xyww;
      }
    `,
    fragmentShader:`
      varying vec3 direction;
      uniform vec3 zenith,rim,mist,solar,lightTint;
      uniform vec4 phase,contribution;
      uniform float veil,underwater,scattering;
      uniform samplerCube cube;
      uniform sampler2D sunMap,moonMap;
      uniform vec3 sprites;

      float cell(vec2 p){
        vec3 h=fract(p.xyx*vec3(.1031,.103,.0973));
        h+=dot(h,h.yzx+33.33);
        return fract((h.x+h.y)*h.z);
      }
      void main(){
        vec3 d=normalize(direction);
        float day=phase.x;
        vec3 lightDir=solar.y>=0.?solar:-solar;
        float facing=max(0.,dot(lightDir,d));
        float gradient=smoothstep(0.,.38,d.y);
        vec3 sky=mix(rim,zenith,gradient);
        if(contribution.w>.5){
          vec3 face=textureCube(cube,d).rgb;
          float power=contribution.x+day*contribution.y+contribution.z*facing;
          sky=mix(face*power,sky,scattering*(1.-gradient)*.55);
        }else{
          sky*=contribution.x+contribution.y;
        }
        sky+=lightTint*pow(facing,6.)*phase.y*.64*smoothstep(-.045,.1,d.y);
        if(d.y>0.){
          vec2 star=floor(d.xz/(d.y+.32)*165.);
          float stars=1.-smoothstep(.015,.39,day);
          sky+=vec3(.73,.82,1.)*step(.998,cell(star))*stars*smoothstep(.02,.35,d.y);
          bool sun=solar.y>=0.;
          bool textured=(sun?sprites.x:sprites.y)>.5;
          // Local sprites include glow. Apply the extra atmospheric glare only once.
          float halo=pow(facing,24.+phase.w*12.)*(textured?.055:.18);
          sky+=lightTint*halo*phase.z*contribution.z;
          if(facing>.9){
            vec3 axis=abs(lightDir.z)>.99?vec3(0.,1.,0.):vec3(0.,0.,1.);
            vec3 u=normalize(cross(axis,lightDir));
            vec3 v=cross(lightDir,u);
            vec2 q=vec2(dot(d,u),dot(d,v))/(facing*(sun?.30:.20));
            float edge=max(abs(q.x),abs(q.y));
            if(edge<1.&&textured){
              vec2 uv=q*.5+.5;
              // Preview has a time of day but no simulated calendar. Use a full moon.
              if(!sun&&sprites.z>.5)uv=vec2(uv.x*.25,.5+uv.y*.5);
              vec4 pixel=sun?texture2D(sunMap,uv):texture2D(moonMap,uv);
              vec3 radiance=pixel.rgb*pixel.a;
              if(sun)radiance=mix(radiance,vec3(max(radiance.r,radiance.g)),.35);
              sky+=max(vec3(0.),1.-sky)*radiance;
            }else if(!textured&&edge<.25){
              float crater=step(.74,cell(floor(q*16.)));
              sky=sun?vec3(1.,1.,.94):vec3(.66,.77,.97)*(1.-crater*.42);
            }
          }
        }
        // At and below the horizon, meet the opaque fog at the chunk boundary.
        float clearSky=smoothstep(0.,.075,d.y)*(1.-underwater);
        gl_FragColor=vec4(mix(mist,sky,clearSky),veil);
        #include <colorspace_fragment>
      }
    `
  }));
  constructor(){
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=-100;
  }
  texture(next?:T.CubeTexture){
    const u=this.uniforms;
    u.cube.value?.dispose();
    u.cube.value=next??null;
  }
  art(images:SkyArt){
    const u=this.uniforms;
    for(const [slot,image] of [[u.sunMap,images.sun],[u.moonMap,images.moon]] as const){
      slot.value?.dispose();slot.value=null;
      if(!image)continue;
      const map=slot.value=new T.Texture(image);
      map.colorSpace=T.SRGBColorSpace;
      map.magFilter=map.minFilter=T.NearestFilter;
      map.generateMipmaps=false;map.needsUpdate=true;
    }
    u.sprites.value.set(Number(!!images.sun),Number(!!images.moon),Number(images.phases));
  }
  update(p:EnvironmentFrame,solar:T.Vector3){
    const u=this.uniforms;
    u.solar.value.copy(solar);
    u.zenith.value.set(p.sky).multiplyScalar(p.exposure);
    u.rim.value.set(p.submerged?p.fog:p.horizon).multiplyScalar(p.exposure);
    u.mist.value.set(p.fog);
    u.phase.value.set(p.daylight,p.dusk,p.glow,p.glare);
    u.lightTint.value.set(p.sun).multiplyScalar(Math.min(p.sunPower,2));
    u.underwater.value=Number(p.submerged);
    u.scattering.value=Number(p.scattering);
    u.contribution.value.set(.2*p.cubeAmbient,.8*p.cubeSky,p.cubeSun,Number(!!u.cube.value));
  }
  waterFog(color:string){
    this.uniforms.mist.value.set(color);
  }
  fade(amount:number){
    this.mesh.visible=amount<1;
    this.uniforms.veil.value=1-amount;
  }
  dispose(){
    this.texture();
    this.uniforms.sunMap.value?.dispose();
    this.uniforms.moonMap.value?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
