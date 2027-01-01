import * as T from 'three';
import {environmentFrame,immersionAt,type EnvironmentFrame} from './environmentFrame';
import {WorldSky} from './sky';
import {CloudLayer} from './clouds';
import type {SkyArt} from './worldAssets';
import {TerrainLighting} from './terrainLighting';
import {terrainSlots} from './terrainMaterials';
import {UnderwaterLayer} from './underwater';

const white=new T.Color(0xffffff);
export interface LightControls {hour:number;shadows:boolean;haze:number;brightness:number}
export interface WorldBounds {center:T.Vector3;radius:number;groundView:boolean}

// One instance owns the lighting for one Viewport. Scene data and GPU
// objects are never shared between an editing window and a preview.
export class WorldEnvironment {
  readonly sky=new WorldSky();
  private clouds=new CloudLayer();
  private underwater=new UnderwaterLayer();
  private forward=new T.Vector3();
  readonly terrain:TerrainLighting;
  private sun=new T.DirectionalLight();
  private ambient=new T.AmbientLight();
  private lamps:T.PointLight[]=[];
  private fill=new T.Color();
  private intensity=1;
  private frame=environmentFrame({settings:{}},10);
  private immersed=false;
  private entered?:number;
  private distance=1;
  private edge=1;
  private renderer:T.WebGLRenderer;
  private bounds?:WorldBounds;
  private controls?:LightControls;
  constructor(private scene:T.Scene,renderer:T.WebGLRenderer,private materials:T.MeshLambertMaterial[]){
    this.renderer=renderer;
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.autoUpdate=false;
    this.terrain=new TerrainLighting(materials);
    this.sun.shadow.mapSize.set(1536,1536);
    this.sun.shadow.normalBias=.042;
    this.sun.shadow.bias=-.00008;
    scene.add(this.sun,this.sun.target,this.ambient,this.sky.mesh,this.clouds.group,this.underwater.mesh);
  }
  art(art:SkyArt){
    this.sky.art(art);
    this.terrain.waterArt(art);
    this.underwater.art(art.underwater);
    if(art.clouds)this.clouds.texture(art.clouds);
  }
  setCube(texture?:T.CubeTexture){
    this.sky.texture(texture);
    if(this.bounds&&this.controls)this.apply(this.bounds,this.controls,this.frame);
  }
  apply(bounds:WorldBounds,controls:LightControls,frame?:EnvironmentFrame){
    const {center,radius,groundView}=bounds;
    this.bounds=bounds;this.controls=controls;
    const air=this.frame=frame??environmentFrame({settings:{}},controls.hour);
    const p=this.immersed?{...air,...air.immersion}:air;
    const solar=new T.Vector3(-Math.cos(p.angle),Math.sin(p.angle)*Math.cos(p.tilt),Math.sin(p.angle)*Math.sin(p.tilt));
    const light=solar.clone();
    if(light.y<0)light.negate();
    light.y=Math.max(.09,light.y);light.normalize();
    const sun=this.sun;
    sun.target.position.copy(center);
    sun.position.copy(center).addScaledVector(light,radius*3);
    sun.color.set(p.sun);
    sun.castShadow=controls.shadows;
    sun.shadow.radius=p.soft?3:1;
    Object.assign(sun.shadow.camera,{left:-radius,right:radius,bottom:-radius,top:radius,near:.1,far:radius*8});
    sun.shadow.camera.updateProjectionMatrix();
    const type=p.soft?T.PCFShadowMap:T.BasicShadowMap;
    if(this.renderer.shadowMap.type!==type){
      this.renderer.shadowMap.type=type;
      for(const m of this.materials)m.needsUpdate=true;
    }
    this.renderer.shadowMap.needsUpdate=true;
    this.intensity=controls.brightness/100;
    this.fill.set(p.ambient);
    this.materials[terrainSlots.water].opacity=p.opacity;
    this.sky.update(p,solar);
    this.clouds.update(p);
    // The editing camera starts outside the volume. Keep the whole plot
    // legible there. Ground previews fade the edge of the loaded chunks.
    const edge=groundView?Math.max(12,radius*.51):10000;
    // Keep the sample's edge fade separate from authored render-distance units.
    const distance=controls.haze?p.renderDistance??(groundView?edge*28:radius*150)/controls.haze:10000;
    this.distance=distance;this.edge=edge;
    this.terrain.update(p,light,distance,edge);
    for(const lamp of this.lamps)lamp.color.set(p.emitter);
  }
  lampsAt(positions:T.Vector3[]){
    while(this.lamps.length>positions.length){
      const lamp=this.lamps.pop()!;
      this.scene.remove(lamp);lamp.dispose();
    }
    positions.forEach((v,i)=>{
      if(!this.lamps[i]){
        const lamp=new T.PointLight(this.frame.emitter,8,9,2);
        this.lamps.push(lamp);this.scene.add(lamp);
      }
      this.lamps[i].position.copy(v);
    });
  }
  medium(immersed:boolean){
    if(immersed===this.immersed)return;
    this.immersed=immersed;
    this.entered=undefined;
    if(this.bounds&&this.controls)this.apply(this.bounds,this.controls,this.frame);
  }
  tick(now:number,map:number,ortho:number,camera:T.Camera){
    const p=this.frame;
    this.sun.intensity=(1-map)*p.sunPower*this.intensity;
    this.ambient.color.copy(this.fill).lerp(white,map);
    this.ambient.intensity=T.MathUtils.lerp(p.ambientPower*this.intensity*p.exposure,Math.PI,map);
    for(const lamp of this.lamps)lamp.intensity=8*(1-map);
    this.sky.fade(ortho);
    // The plot's floor substitutes for the overworld sea-level reference.
    // Do not cover the editor with clouds while surveying it from above.
    const height=(this.bounds?.center.y??0)+128.33;
    camera.getWorldDirection(this.forward);
    const visible=!this.immersed&&camera.position.y<height+4&&this.forward.y>-.48;
    this.underwater.update(this.immersed,this.forward,p.daylight*this.intensity);
    this.clouds.move(camera,height,visible?ortho:1,now);
    let adapting=false;
    if(this.immersed&&p.transition){
      // Reduced motion uses the final view. Do not rebuild lighting or shadow
      // maps as visibility adapts, only update distance and color uniforms.
      this.entered??=now;
      const elapsed=now?(now-this.entered)/1000:p.transition.end;
      const fog=immersionAt(p,elapsed,this.distance);
      this.terrain.fog(fog,this.distance,this.edge);
      this.sky.waterFog(fog.fog);
      adapting=elapsed<p.transition.end;
    }
    const animated=this.terrain.tick(now,map,this.controls?.haze===0&&!this.immersed?1:ortho);
    return {water:(animated||adapting)&&map<1,clouds:this.clouds.group.visible};
  }
  dispose(){
    this.lampsAt([]);
    this.sky.dispose();
    this.terrain.dispose();
    this.underwater.dispose();
    this.clouds.dispose();
    this.sun.shadow.dispose();
  }
}
