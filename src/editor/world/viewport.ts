import * as T from 'three';
import {addonMaterials,terrainSlots} from './terrainMaterials';
import {TerrainBatches} from './terrainBatches';
import {EditOutline} from './editOutline';
import {SceneMarkers} from './markers';
import {CameraRig,type CameraUpdate,type Mode} from './cameraRig';
import {SelectionHandles} from './handles';
import type {Vec,Block} from '../../../electron/platforms/bedrock/world/types';
import type {Hit} from '../../../electron/platforms/bedrock/world/placement';
import {bounds,inside,idx,plus,pos,sizeOf,vec,type Box,type Stroke,type WorldSurface} from './model';
import {buildChunk,paletteShapes} from './mesh';
import {divePoint,eyeInWater} from './water';
import {partsAt,shape} from './shape';
import {elementTransform,elementBounds} from './elementTransform';
import type {Tiles} from './tiles';
import {WorldEnvironment} from './environment';
import type {EnvironmentFrame} from './environmentFrame';
import type {SkyArt} from './worldAssets';
export type {Mode} from './cameraRig';
export type {Hit};
const vector=(a:Vec)=>new T.Vector3(...a);
const wire=(color:number)=>{
  const g=new T.BoxGeometry(),l=new T.LineSegments(new T.EdgesGeometry(g),new T.LineBasicMaterial({color,depthTest:false,transparent:true}));
  g.dispose();
  l.visible=false;l.renderOrder=8;
  return l;
};
export class Viewport {
  private renderer:T.WebGLRenderer;
  private scene=new T.Scene();
  readonly rig:CameraRig;
  readonly handles:SelectionHandles;
  get navigation(){return this.rig.navigation;}
  private environment:WorldEnvironment;
  private environmentFrame?:EnvironmentFrame;
  private wet=false;
  private immersed=false;
  get submerged(){return this.immersed;}
  onMedium?:(submerged:boolean)=>void;
  private nearGround=false;
  private gridRange={value:10000};
  private timer=0;
  private onscreen=true;
  private visibility:IntersectionObserver;
  private reduced:MediaQueryList;
  private grid=new T.GridHelper(256,256,0x7690a3,0x4a6071);
  private chunkGrid=new T.GridHelper(256,16,0x89edff,0xc8effd);
  private contours=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x0d243c,transparent:true,opacity:.63,depthTest:false}));
  private showRelief=false;
  private markers=new SceneMarkers();
  private outline?:EditOutline;
  private actor?:number;
  private single=wire(0x65caff);
  private selection=wire(0x53fbea);
  private hover=wire(0xffda7a);
  private steps=[wire(0xffda7a),wire(0xffda7a)];
  private ghost=new T.InstancedMesh(new T.BoxGeometry(1.012,1.012,1.012),new T.MeshBasicMaterial({
    color:0x55efce,transparent:true,opacity:.44,depthWrite:false}),16384);
  private chunks=new Map<number,T.Mesh>();
  private batches=new TerrainBatches();
  private materials=[new T.MeshLambertMaterial({vertexColors:true,alphaTest:.36,side:T.FrontSide}),
    new T.MeshLambertMaterial({vertexColors:true,transparent:true,side:T.DoubleSide,forceSinglePass:true,depthWrite:false}),
    new T.MeshLambertMaterial({vertexColors:true,alphaTest:.36,side:T.DoubleSide}),
    ...addonMaterials()];
  private hour=10;
  private shadows=true;
  private haze=28;
  private brightness=100;
  private observer:ResizeObserver;
  private tiles?:Tiles;
  private shapes:ReturnType<typeof paletteShapes>=[];
  private pendingChunks=new Set<number>();
  private frameId=0;
  private last=0;
  private gridOn=true;
  private drafting=false;
  private height=0;
  private m?:WorldSurface;
  cut=0;
  get camera(){return this.rig.camera;}
  constructor(readonly canvas:HTMLCanvasElement,tap?:(event:PointerEvent)=>void,update?:CameraUpdate,private readonly groundView=false){
    this.renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});
    this.renderer.setPixelRatio(Math.min(2,canvas.ownerDocument.defaultView!.devicePixelRatio));
    this.environment=new WorldEnvironment(this.scene,this.renderer,this.materials);
    this.rig=new CameraRig(canvas,this.draw,tap,update,groundView,groundView?undefined:e=>{
      const h=this.pick(e);
      return h&&vector(plus(h.point,h.local));
    });
    const host=canvas.ownerDocument.defaultView!;
    this.reduced=host.matchMedia('(prefers-reduced-motion: reduce)');
    this.visibility=new host.IntersectionObserver(entries=>{
      this.onscreen=entries[0].isIntersecting;
      if(this.onscreen)this.draw();
    });
    this.visibility.observe(canvas);
    this.handles=new SelectionHandles(canvas,()=>this.camera,this.draw);
    this.scene.add(this.handles.root);
    // At eye level the construction grid otherwise extends beyond the
    // loaded terrain, producing a second horizon across the sky.
    this.grid.material.onBeforeCompile=shader=>{
      shader.uniforms.gridRange=this.gridRange;
      shader.vertexShader='varying vec2 gridOffset;\n'+shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n gridOffset=(modelMatrix*vec4(position,1.)).xz-cameraPosition.xz;');
      shader.fragmentShader='varying vec2 gridOffset; uniform float gridRange;\n'+shader.fragmentShader.replace(
        '#include <opaque_fragment>','diffuseColor.a*=1.-smoothstep(gridRange*.65,gridRange,length(gridOffset));\n#include <opaque_fragment>');
    };
    this.grid.material.transparent=true;this.grid.material.opacity=.39;this.grid.material.depthWrite=false;
    this.ghost.visible=false;this.ghost.frustumCulled=false;this.ghost.renderOrder=7;
    this.chunkGrid.material.transparent=true;this.chunkGrid.material.opacity=.5;this.chunkGrid.material.depthTest=false;
    this.chunkGrid.renderOrder=5;this.contours.renderOrder=6;
    this.scene.add(this.markers.root,this.single,this.selection,this.hover,...this.steps,this.ghost,this.grid,this.chunkGrid,this.contours);
    this.observer=new host.ResizeObserver(this.resize);
    this.observer.observe(canvas);
    this.resize();
  }
  setTiles(t:Tiles,rebuild=true){
    // Atlas coordinates are local to a page. Never display a previous
    // page's meshes while the new terrain is being built.
    this.clearChunks();
    this.shapes=[];
    this.tiles?.texture.dispose();this.tiles=t;
    for(const m of this.materials){m.map=t.texture;m.needsUpdate=true;}
    if(rebuild)this.refresh();
  }
  light(hour=this.hour,shadows=this.shadows,haze=this.haze,brightness=this.brightness,frame:EnvironmentFrame|null|undefined=undefined){
    if(frame!==undefined)this.environmentFrame=frame??undefined;
    this.hour=hour;this.shadows=shadows;this.haze=haze;this.brightness=brightness;
    const [x,,z]=this.m?.v.size??[1,1,1];
    const center=new T.Vector3(x/2,Math.min(this.cut,this.height),z/2);
    this.gridRange.value=this.nearGround?Math.max(x,z)*.36:10000;
    this.environment.apply({center,radius:Math.max(8,Math.max(x,z)*.82),groundView:this.nearGround},
      {hour,shadows,haze,brightness},this.environmentFrame);
    this.draw();
  }
  setEnvironment(frame?:EnvironmentFrame){
    const changed=this.environmentFrame?.block!==frame?.block;
    this.environmentFrame=frame;
    this.light();
    if(changed)this.locateLights();
  }
  setSkybox(texture?:T.CubeTexture){this.environment.setCube(texture);this.draw();}
  setSkyArt(art:SkyArt){
    this.environment.art(art);
    this.draw();
  }
  private locateLights(){
    const v=this.m?.v,points:T.Vector3[]=[],block=this.environmentFrame?.block;
    if(v&&block){
      const ids=new Set(v.palette.flatMap((b,i)=>b.name===block?[i+1]:[]));
      if(ids.size)for(let i=0;i<v.cells.length&&points.length<4;i++){
        if(!ids.has(v.cells[i]))continue;
        const p=pos(v,i);
        if(p[1]<=this.cut)points.push(vector(p).add(new T.Vector3(.5,1.15,.5)));
      }
    }else{
      for(const mesh of this.chunks.values()){
        for(const p of mesh.geometry.userData.emitters??[])points.push(p);
        if(points.length>=4)break;
      }
    }
    this.environment.lampsAt(points.slice(0,4));
  }
  load(model:WorldSurface,cut:number,drafting:boolean,mode:Mode='perspective'){
    this.clearChunks();
    this.m=model;this.cut=cut;this.drafting=drafting;
    this.environment.terrain.origin(model.v.origin);
    const [sx,,sz]=model.v.size;
    const heights:number[]=[];
    for(let x=0;x<sx;x++)for(let z=0;z<sz;z++){
      const y=model.surface(x,z,cut);
      if(y>=0)heights.push(y+1);
    }
    heights.sort((a,b)=>a-b);
    this.height=heights[Math.floor(heights.length*.5)]??0;
    this.grid.position.set(Math.floor(sx/2),-.018,Math.floor(sz/2));
    this.chunkGrid.position.set(Math.floor(sx/32)*16-model.v.origin[0]%16,0,Math.floor(sz/32)*16-model.v.origin[2]%16);
    this.nearGround=false;
    this.rig.reset(mode);this.light();this.mark();this.focus();this.refresh();
  }
  sync(model:WorldSurface,dirty?:Iterable<number>){
    this.m=model;
    this.refresh(dirty);
  }
  selectActor(index?:number){
    this.actor=index;
    this.markers.update(this.m?.structure,this.cut,index);this.draw();
  }
  pickActor(ev:PointerEvent){
    const rect=this.canvas.getBoundingClientRect(),ray=new T.Raycaster();
    this.camera.updateMatrixWorld();
    ray.setFromCamera(new T.Vector2((ev.clientX-rect.left)/rect.width*2-1,1-(ev.clientY-rect.top)/rect.height*2),this.camera);
    return this.markers.pick(ray);
  }
  setMode(mode:Mode){this.rig.switchMode(mode,()=>this.focus());}
  focus(box?:Box){
    if(!this.m)return;
    if(this.nearGround){this.nearGround=false;this.light();}
    const [x,y,z]=this.m.v.size;
    const lift=this.drafting&&!box ? .06*Math.max(x,z):0;
    const center=box?vector(plus(bounds(box)[0],vec(k=>sizeOf(box)[k]/2))):
      new T.Vector3(x/2,this.drafting?y/2-lift:Math.min(this.cut+.5,this.height),z/2);
    const scale=box?sizeOf(box):[x,this.drafting?y:0,z];
    this.rig.focus(center,scale,this.drafting,lift);
  }
  // A near-ground camera inside the volume for judging the horizon and fog.
  // For a sparse import look towards the central chunk from above its surface.
  horizon(imported=false){
    if(!this.m)return;
    const [sx,,sz]=this.m.v.size;
    this.nearGround=true;
    this.light();
    this.rig.reset('perspective');
    const cam=this.rig.perspective;
    const x=sx/2,z=sz/2;
    const center=this.m.surface(x,z,this.cut);
    const y=imported&&center>=0?center+1:this.height;
    const target=new T.Vector3(x,y+(imported?0:.7),z);
    const eyeX=Math.max(1,x-(imported?11:Math.min(x*.32,14))),eyeZ=z+(imported?9:1.8);
    const hill=this.m.surface(Math.floor(eyeX),Math.floor(eyeZ),this.cut)+1;
    cam.position.set(eyeX,Math.max(y,hill)+(imported?8:2.35),eyeZ);
    this.rig.navigation.frame(target);
  }
  lightView(){
    if(!this.m)return;
    this.nearGround=true;
    this.light();
    this.rig.reset('perspective');
    const [w,,d]=this.m.v.size;
    const at=new T.Vector3(w/2+.5,5.35,d/2+.5);
    this.rig.perspective.position.copy(at).add(new T.Vector3(-3.8,2.35,5));
    this.rig.navigation.frame(at);
  }
  waterView(){
    if(!this.m||!this.wet)return;
    const point=divePoint(this.m.v,this.shapes,this.cut);
    if(!point)return;
    const {x,y,z}=point;
    return ()=>{
      this.nearGround=true;
      this.light();
      this.rig.reset('perspective');
      this.rig.perspective.position.set(x,y,z);
      this.rig.navigation.frame(new T.Vector3(x+12,y,z));
    };
  }
  private resize=()=>{
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(!w||!h)return;
    const density=Math.min(2,this.canvas.ownerDocument.defaultView!.devicePixelRatio);
    this.canvas.parentElement?.style.setProperty('--density',String(density));
    if(this.renderer.getPixelRatio()!==density)this.renderer.setPixelRatio(density);
    this.renderer.setSize(w,h,false);
    this.rig.resize(w/h);
    // Resizing clears the drawing buffer after the current animation frame.
    // Paint in the same resize notification, including while dragging a splitter.
    const host=this.canvas.ownerDocument.defaultView!;
    if(this.frameId)host.cancelAnimationFrame(this.frameId);
    this.paint(host.performance.now());
  };
  // Opt in explicitly: a loaded LevelDB window is not an editing boundary.
  setEditBounds(box?:Box){
    if(box&&!this.outline){
      this.outline=new EditOutline();
      this.scene.add(this.outline.root);
    }
    this.outline?.set(box);
    this.draw();
  }
  // Tool-owned markers share this renderer and its projection. The caller
  // retains ownership of the geometry and removes it before disposing it.
  overlay(marker:T.Object3D){
    this.scene.add(marker);this.draw();
    return ()=>{this.scene.remove(marker);this.draw();};
  }
  invalidate(){this.draw();}
  setGrid(on:boolean){this.gridOn=on;this.draw();}
  relief(on:boolean){
    this.showRelief=on;
    if(this.m&&on){
      const [w,,d]=this.m.v.size,h=new Int16Array(w*d),lines:number[]=[];
      for(let x=0;x<w;x++)for(let z=0;z<d;z++){
        const i=x*d+z,y=this.m.surface(x,z,this.cut);
        h[i]=y<0?-32768:Math.floor((y+this.m.v.origin[1])/4);
        if(x&&h[i]!==h[i-d])lines.push(x,0,z,x,0,z+1);
        if(z&&h[i]!==h[i-1])lines.push(x,0,z,x+1,0,z);
      }
      this.contours.geometry.dispose();
      this.contours.geometry=new T.BufferGeometry();
      this.contours.geometry.setAttribute('position',new T.Float32BufferAttribute(lines,3));
    }
    this.draw();
  }
  refreshMaterial(name:string){
    const v=this.m?.v;
    if(!v)return;
    const matches=Uint8Array.from([0,...v.palette.map(b=>Number(b.name===name))]);
    const {cells,secondary}=v;
    this.refresh((function*(){
      for(let i=0;i<cells.length;i++)if(matches[cells[i]]||matches[secondary?.[i]??0])yield i;
    })());
  }
  refresh(dirty?:Iterable<number>){
    if(!this.m||!this.tiles)return;
    const v=this.m.v,[sx,,sz]=v.size;
    const keys=this.pendingChunks;
    this.markers.update(this.m.structure,this.cut,this.actor);
    this.tiles.flush();
    this.shapes=paletteShapes(v,this.tiles,dirty?this.shapes:undefined);
    if(dirty){
      // A one-cell halo covers shared faces, corner light, connections and
      // both liquid storages, including diagonal neighbors at chunk corners.
      const stride=v.size[1]*sz;
      for(const i of dirty){
        const x=Math.floor(i/stride),z=i%sz;
        const xmax=Math.min(x+1,sx-1)>>4,zmax=Math.min(z+1,sz-1)>>4;
        for(let a=Math.max(x-1,0)>>4;a<=xmax;a++)
          for(let b=Math.max(z-1,0)>>4;b<=zmax;b++)keys.add(a*4096+b);
      }
    }else{
      keys.clear();
      const all=new Set(this.chunks.keys());
      for(let x=0;x<sx;x+=16)for(let z=0;z<sz;z+=16)all.add((x>>4)*4096+(z>>4));
      const distance=(key:number)=>Math.abs((key>>12)*16+8-sx/2)+Math.abs((key%4096)*16+8-sz/2);
      // Preserve the deterministic lamp order of the environment preview.
      for(const key of this.groundView?all:[...all].sort((a,b)=>distance(a)-distance(b)))keys.add(key);
    }
    // The environment inspector queries waterView immediately after load.
    // The editable viewport instead folds overlapping brush/atlas updates
    // into the next draw, with picking already using the newest volume.
    if(this.groundView)this.rebuildChunks(Infinity);
    this.draw();
  }
  private rebuildChunks(deadline:number){
    if(!this.m||!this.tiles||!this.pendingChunks.size)return;
    const v=this.m.v,[sx,,sz]=v.size;
    const keys=new Set<number>();
    for(const key of this.pendingChunks){
      if(keys.size && performance.now()>=deadline)break;
      this.pendingChunks.delete(key);
      keys.add(key);
      const old=this.chunks.get(key);
      if(old){old.removeFromParent();old.geometry.dispose();this.chunks.delete(key);}
      const x=(key>>12)*16,z=(key%4096)*16;
      if(x>=sx||z>=sz)continue;
      const geo=buildChunk(v,this.tiles,this.cut,x,z,this.shapes);
      if(!geo)continue;
      const mesh=new T.Mesh(geo,this.materials);
      mesh.castShadow=true;mesh.receiveShadow=true;
      mesh.matrixAutoUpdate=false;
      this.chunks.set(key,mesh);
    }
    this.batches.update(this.scene,this.chunks,keys,this.materials[terrainSlots.standard]);
    this.wet=Array.from(this.chunks.values()).some(m=>m.geometry.groups.some(g=>g.materialIndex===terrainSlots.water||g.materialIndex===terrainSlots.lava));
    if(!this.pendingChunks.size){
      this.locateLights();
      if(this.showRelief)this.relief(true);
    }else this.draw();
    this.renderer.shadowMap.needsUpdate=true;
  }
  private clearChunks(){
    this.pendingChunks.clear();
    this.batches.dispose();
    for(const mesh of this.chunks.values()){
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.chunks.clear();
    this.wet=false;
  }
  // Amanatides–Woo traversal is independent of triangle count, including in plan view.
  pick(ev:MouseEvent,plane?:number,includeFluid=false,strokeFace?:Hit):Hit|undefined{
    if(!this.m)return;
    const v=this.m.v,[sx,,sz]=v.size;
    const rect=this.canvas.getBoundingClientRect(),ray=new T.Raycaster();
    this.camera.updateMatrixWorld();
    ray.setFromCamera(new T.Vector2((ev.clientX-rect.left)/rect.width*2-1,1-(ev.clientY-rect.top)/rect.height*2),this.camera);
    const {direction:d,origin:o}=ray.ray;
    const contact=(point:Vec,normal:Vec,world:T.Vector3,floor=false):Hit=>{
      const look=this.camera.getWorldDirection(new T.Vector3());
      if(Math.hypot(look.x,look.z)<1e-6){
        look.x=-Math.sin(this.camera.rotation.y)*1e-5;
        look.z=-Math.cos(this.camera.rotation.y)*1e-5;
      }
      return {point,normal,local:vec(k=>T.MathUtils.clamp(world.getComponent(k)-point[k],0,1)),
        look:[look.x,look.y,look.z],floor};
    };
    // Keep a place stroke on its starting face, even across a gap or a
    // foreground obstruction. A ray missing the work area suspends drawing.
    if(strokeFace){
      const {point:base,local,normal}=strokeFace;
      const axis=normal.findIndex(n=>n!==0);
      const n=vector(normal);
      const p=ray.ray.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(n,vector(plus(base,local))),new T.Vector3());
      if(!p||axis<0)return;
      const point=vec(k=>k===axis?base[k]:Math.floor(p.getComponent(k)));
      const destination=plus(point,normal);
      if(inside(v,destination)&&destination[1]<=this.cut)return contact(point,normal,p);
      return;
    }
    if(plane!==undefined){
      const p=ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-plane),new T.Vector3());
      if(!p)return;
      const point:Vec=[Math.floor(p.x),plane,Math.floor(p.z)];
      if(inside(v,point))return contact(point,[0,1,0],p,true);
      return;
    }
    const max=new T.Vector3(sx,this.cut+1,sz),box=new T.Box3(new T.Vector3(),max);
    const p=box.containsPoint(o)?o.clone():ray.ray.intersectBox(box,new T.Vector3());
    if(!p)return;
    const normal:Vec=[0,0,0];
    for(let k=0;k<3;k++){
      if(Math.abs(p.getComponent(k)-max.getComponent(k))<1e-5)normal[k]=1;
      else if(Math.abs(p.getComponent(k))<1e-5)normal[k]=-1;
    }
    p.addScaledVector(d,.00001);
    const point=vec(k=>Math.floor(p.getComponent(k))),sign=vec(k=>Math.sign(d.getComponent(k)));
    const dt=vec(k=>Math.abs(1/d.getComponent(k)));
    const t=vec(k=>sign[k]?(point[k]+Number(sign[k]>0)-p.getComponent(k))/d.getComponent(k):Infinity);
    let entry=-.00001;
    while(inside(v,point)&&point[1]<=this.cut){
      const i=idx(v,point);
      const shape=this.shapes[v.cells[i]];
      if(shape){
        if(shape.solid||shape.cross||shape.water||shape.lava||includeFluid&&this.shapes[v.secondary?.[i]??0]?.water)
          return contact(point,normal,p.clone().addScaledVector(d,entry));
        // A ray passing over a slab or between posts continues to the next
        // voxel. The nearest exposed sub-face supplies the placement normal.
        let distance=Infinity;
        const hit=new T.Vector3(),base=vector(point),nearest=new T.Vector3();
        const pieces=partsAt(v,this.shapes,i,...point,this.cut);
        // Thin crossed plants must remain selectable from straight above.
        const crossed=pieces.length>=2&&pieces.every(p=>p.from[0]===p.to[0]||p.from[2]===p.to[2]);
        const local=new T.Ray(o.clone().sub(base).multiplyScalar(16),d);
        for(const piece of crossed?[undefined]:pieces){
          const transform=piece&&elementTransform(piece);
          const test=transform?local.clone().applyMatrix4(transform.clone().invert()):local;
          const box=piece?new T.Box3(vector(piece.from),vector(piece.to)):elementBounds(pieces);
          if(!test.intersectBox(box,hit))continue;
          const world=hit.clone();
          if(transform)world.applyMatrix4(transform);
          world.multiplyScalar(1/16).add(base);
          const squared=world.distanceToSquared(o);
          if(squared>=distance)continue;
          distance=squared;
          nearest.copy(world);
          normal.fill(0);
          const side=new T.Vector3();
          for(let axis=0;axis<3;axis++){
            const at=hit.getComponent(axis);
            const lo=box.min.getComponent(axis),hi=box.max.getComponent(axis);
            if(lo===hi){side.setComponent(axis,test.direction.getComponent(axis)>0?-1:1);break;}
            if(Math.abs(at-lo)<1e-6){side.setComponent(axis,-1);break;}
            if(Math.abs(at-hi)<1e-6){side.setComponent(axis,1);break;}
          }
          if(transform)side.transformDirection(transform);
          const axis=Math.abs(side.y)>=Math.max(Math.abs(side.x),Math.abs(side.z))-1e-6?1:Math.abs(side.x)>Math.abs(side.z)?0:2;
          normal[axis]=Math.sign(side.getComponent(axis));
        }
        if(Number.isFinite(distance))return contact(point,normal,nearest);
      }
      const k=t[0]<t[1]?(t[0]<t[2]?0:2):(t[1]<t[2]?1:2);
      entry=t[k];
      if(point[1]===0&&k===1&&sign[1]<0&&v.locked[i]!==2)return contact(point,[0,1,0],p.clone().addScaledVector(d,entry),true);
      point[k]+=sign[k];t[k]+=dt[k];normal.fill(0);normal[k]=-sign[k];
    }
  }
  mark(box?:Box,hover?:Vec,r=0,handles=false,single?:Vec,placement?:Block){
    this.handles.set(handles?box:undefined);
    const set=(l:typeof this.hover,b?:Box)=>{
      l.visible=!!b;
      if(!b)return;
      const size=sizeOf(b);
      l.position.copy(vector(plus(bounds(b)[0],vec(k=>size[k]/2))));
      l.scale.copy(vector(size)).addScalar(.012);
    };
    set(this.selection,box);
    set(this.single,single?[single,single]:undefined);
    set(this.hover,hover?[plus(hover,[-r,0,-r]),plus(hover,[r,0,r])]:undefined);
    for(const line of this.steps)line.visible=false;
    if(hover&&!r&&placement&&/^minecraft:.*_(stairs|slab|door)$/.test(placement.name)){
      const lines=[this.hover,...this.steps];
      const door=placement.name.endsWith('_door');
      shape(placement).parts.slice(0,3).forEach(({from,to},i)=>{
        const line=lines[i];
        line.visible=true;
        line.position.copy(vector(vec(k=>hover[k]+(door&&k===1?1:(from[k]+to[k])/32))));
        line.scale.copy(vector(vec(k=>door&&k===1?2:(to[k]-from[k])/16))).addScalar(.012);
      });
    }else if(hover&&!r&&this.m&&inside(this.m.v,hover)){
      const v=this.m.v,i=idx(v,hover),s=this.shapes[v.cells[i]];
      if(s&&!s.solid){
        const parts=partsAt(v,this.shapes,i,...hover,this.cut);
        if(!parts.length){this.hover.visible=false;this.draw();return;}
        const bounds=elementBounds(parts);
        const min=vec(k=>bounds.min.getComponent(k)/16);
        const max=vec(k=>bounds.max.getComponent(k)/16);
        this.hover.position.copy(vector(vec(k=>hover[k]+(min[k]+max[k])/2)));
        this.hover.scale.copy(vector(vec(k=>max[k]-min[k]))).addScalar(.012);
      }
    }
    this.draw();
  }
  preview(changes?:Stroke){
    const g=this.ghost;
    g.visible=!!changes?.size;
    if(changes&&this.m){
      const mat=new T.Matrix4(),step=Math.ceil(changes.size/16384);
      let n=0,i=0;
      for(const key of changes.keys()){
        if(i++%step)continue;
        const [x,y,z]=pos(this.m.v,key);
        g.setMatrixAt(n++,mat.makeTranslation(x+.5,y+.5,z+.5));
      }
      g.count=n;
      g.instanceMatrix.clearUpdateRanges();
      if(n)g.instanceMatrix.addUpdateRange(0,n*16);
      g.instanceMatrix.needsUpdate=true;
      g.boundingSphere=null;
    }
    this.draw();
  }

  private draw=()=>{if(!this.frameId)this.frameId=this.canvas.ownerDocument.defaultView!.requestAnimationFrame(this.paint);};
  private paint=(now:number)=>{
    this.frameId=0;
    if(this.pendingChunks.size)this.rebuildChunks(performance.now()+5);
    const {map,ortho}=this.rig.step(now,Math.min(.05,(now-this.last)/1000));
    this.last=now;
    const wet=ortho===0&&this.wet&&!!this.m&&eyeInWater(this.m.v,this.shapes,this.cut,this.camera.position);
    if(this.immersed!==wet){
      this.immersed=wet;
      this.environment.medium(wet);
      this.onMedium?.(wet);
    }
    const motion=this.environment.tick(this.reduced.matches?0:now,map,ortho,this.camera);
    this.canvas.parentElement?.style.setProperty('--map-fade',map*100+'%');
    this.grid.visible=this.gridOn&&map<1;
    this.grid.material.opacity=(1-map)*.16;
    this.chunkGrid.visible=this.gridOn&&map>0;
    this.chunkGrid.material.opacity=.5*map;
    this.contours.visible=map>0&&this.showRelief;
    this.contours.material.opacity=.63*map;
    this.handles.update();
    this.renderer.render(this.scene,this.camera);
    const water=motion.water&&this.wet;
    if((water||motion.clouds)&&this.onscreen&&!this.reduced.matches&&!this.timer){
      this.timer=this.canvas.ownerDocument.defaultView!.setTimeout(()=>{this.timer=0;this.draw();},water?40:125);
    }
  };
  dispose(){
    this.visibility.disconnect();
    this.canvas.ownerDocument.defaultView?.clearTimeout(this.timer);
    this.observer.disconnect();this.rig.dispose();this.canvas.ownerDocument.defaultView?.cancelAnimationFrame(this.frameId);
    this.tiles?.texture.dispose();
    this.clearChunks();
    for(const obj of [this.grid,this.chunkGrid,this.contours,this.single,this.selection,this.hover,...this.steps,this.ghost]){obj.geometry.dispose();obj.material.dispose();}
    this.outline?.dispose();this.markers.dispose();this.ghost.dispose();this.environment.dispose();this.handles.dispose();
    this.materials.forEach(m=>m.dispose());this.renderer.dispose();
  }
}
