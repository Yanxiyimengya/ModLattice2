import { Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, LineBasicMaterial, LineSegments, Mesh, Points,
  PointsMaterial, Quaternion, Vector2, Vector3, type Camera, type Matrix4, type Scene } from 'three';
import { TransformGizmo } from '../renderer/transformGizmo';
import { editableBatch, xyz, type Batch } from './batch';
import { beginJoint, beginModel, jointFrame, modelFrame } from './transform';
import { keyOf, slot, type Part } from './model';
import type { Stage } from './editor';

// The editable batch, packed cuboids and reference player share BoxGeometry's
// two four-corner rings. The last four edges join corresponding corners.
const boxEdges=[0,1,1,3,3,2,2,0,4,5,5,7,7,6,6,4,0,5,1,4,2,7,3,6];

function overlay(scene:Scene,color:number,dots=false) {
  const geometry=new BufferGeometry();
  const flags={color,depthTest:false,depthWrite:false,transparent:true,opacity:.92,toneMapped:false};
  const object=dots?new Points(geometry,new PointsMaterial({...flags,size:8,sizeAttenuation:false})):
    new LineSegments(geometry,new LineBasicMaterial(flags));
  object.renderOrder=dots?22:21;
  object.frustumCulled=false;
  object.visible=false;
  scene.add(object);
  let data:BufferAttribute|undefined, count=0;
  function start(n:number) {
    count=0;
    if(n&&(!data||data.count<n)) {
      if(data)geometry.dispose();
      data=new BufferAttribute(new Float32Array(3*2**Math.ceil(Math.log2(n))),3).setUsage(DynamicDrawUsage);
      geometry.setAttribute('position',data);
    }
  }
  function push(v:Vector3){data!.setXYZ(count++,v.x,v.y,v.z);}
  function finish(opacity=.92){
    object.material.opacity=opacity;
    object.visible=count>0;
    geometry.setDrawRange(0,count);
    if(count){
      data!.clearUpdateRanges();
      data!.addUpdateRange(0,count*3);
      data!.needsUpdate=true;
    }
  }
  function dispose(){object.removeFromParent();geometry.dispose();object.material.dispose();}
  return {start,push,finish,dispose,color:object.material.color};
}

// Renderer-local state only. Source selection, transactions and undo belong
// to the workbench and survive a lost GL context.
export function editingStage(canvas:HTMLCanvasElement,scene:Scene,invalidate:()=>void) {
  let state:Stage|undefined, batch:Batch|undefined, camera:Camera;
  let widget:TransformGizmo|undefined, drag:ReturnType<typeof beginModel>|undefined;
  let node:Group|undefined, key='', frameKey='',focus=0, skipClick=false;
  const lines=overlay(scene,0x6c9cf0), children=overlay(scene,0x6c9cf0);
  const sticks=overlay(scene,0xd4a55e), points=overlay(scene,0xd4a55e,true);
  // Resolve the Lattice palette on theme changes only. Reading CSS in the
  // animation loop would force synchronous layout on every frame.
  function palette(){
    const style=getComputedStyle(canvas);
    const accent=(name:string,fallback:string)=>style.getPropertyValue('--l-accent-'+name).trim()||fallback;
    const steel=accent('steel','#6c9cf0'),amber=accent('amber','#d4a55e');
    widget?.setColors(accent('rose','#dd889d'),accent('teal','#56b8ae'),steel,amber);
    lines.color.set(steel);
    children.color.set(steel);
    sticks.color.set(amber);
    points.color.set(amber);
  }
  palette();
  const theme=new MutationObserver(()=>{palette();invalidate();});
  theme.observe(canvas.ownerDocument.documentElement,{attributes:true,attributeFilter:['data-theme','data-theme-style']});
  const bones=new Map<string,Vector3>(),pan=new Vector3();
  let image:HTMLImageElement|undefined;
  const tmp=new Vector3();
  const identity=new Quaternion();
  const clearClick=()=>{skipClick=false;};
  canvas.parentElement!.addEventListener('pointerdown',clearClick,true);
  function start() {
    if(!state||state.locked)return false;
    if(state.model&&batch&&state.selection.length)drag=beginModel(state,batch);
    else if(node&&state.animation) {
      const player=!state.animation.target.path && !state.animation.target.actor;
      drag=beginJoint(state,jointFrame(node,player),player);
    }
    skipClick=true;
    return !!drag;
  }
  function gizmo() {
    if(widget)return widget;
    widget=new TransformGizmo({canvas,get camera(){return camera;},invalidate,
      overlay(o){scene.add(o);return ()=>o.removeFromParent();}},
      {translate:['X','Y','Z'],rotationSize:575,start,preview:e=>drag?.preview(e),finish:save=>{
        const transaction=drag;drag=undefined;
        transaction?.finish(save);
      }});
    palette();
    return widget;
  }
  let jointZoom=1;
  function reset() {frameKey='';jointZoom=1;pan.setScalar(0);invalidate();}
  function frameJoint(joint?:Group) {
    if (joint && focus!==state!.focus) {
      focus=state!.focus;
      joint.updateWorldMatrix(true,true);
      const bounds=new Box3().setFromObject(joint);
      if (bounds.isEmpty()) joint.getWorldPosition(pan);
      else bounds.getCenter(pan);
      const size=bounds.getSize(tmp);
      jointZoom=Math.min(16,2/Math.max(.125,size.x,size.y,size.z));
    }
    return jointZoom;
  }
  function setImage(next?:HTMLImageElement) {image=next;}
  function prepare(s:Stage) {
    const m=s.model;
    if (state && (state.model!==m || s.key!==state.key || state.tool!==s.tool || s.locked ||
        s.selection!==state.selection || s.bone!==state.bone || s.at!==state.at || s.clip!==state.clip)) widget?.end(false);
    if(key!==s.key){key=s.key;reset();}
    state=s;
    if(!m) {
      if(batch){batch.dispose();batch=undefined;image=undefined;frameKey='';}
      return;
    }
    if(!batch) {
      batch=editableBatch();
      scene.add(batch.mesh);
    }
    batch.setImage(image,s.method);
    const changed=batch.update(m,s.hidden,s.draft);
    if(s.wire!==batch.mesh.material.wireframe)batch.mesh.material.wireframe=s.wire;
    if(frameKey!==key || focus!==s.focus) {
      const p=s.selection.at(-1);
      const selection=focus!==s.focus&&p?(p.cube!==undefined?s.selection:m.branch(p.bone).flatMap<Part>(i=>
        m.bones[i].cubes?.length?m.bones[i].cubes!.map((_,cube)=>({bone:i,cube})):[{bone:i}])):undefined;
      const {offset,scale}=batch.fit(selection);
      focus=s.focus; frameKey=key;
      batch.mesh.position.copy(offset);
      batch.mesh.scale.setScalar(scale);
      jointZoom=1;
    }
    batch.mesh.updateMatrixWorld(true);
    return {changed,unit:batch.mesh.scale.x,origin:batch.mesh.position};
  }
  function move(dx:number,dy:number) {
    if(!camera||widget?.dragging)return;
    const units=2/(camera.projectionMatrix.elements[5]*canvas.clientHeight);
    const distance=camera.projectionMatrix.elements[15]===1?1:camera.position.clone().sub(pan).length();
    pan.add(tmp.set(-dx,dy,0).applyQuaternion(camera.quaternion).multiplyScalar(units*distance));
    invalidate();
  }
  function drawBox(buffer:typeof lines,geo:BufferGeometry,start:number,world:Matrix4) {
    const positions=geo.getAttribute('position');
    for(const i of boxEdges) buffer.push(tmp.fromBufferAttribute(positions,start+i).applyMatrix4(world));
  }
  function finishOutline(direct:number) {
    lines.finish(direct>24*10 ? .55 : direct>24 ? .76 : .92);
    children.finish(direct ? .19 : .42);
  }
  function drawSelection(s:Stage,b:Batch) {
    const m=s.model!,p=s.selection.at(-1);
    let selected:Part[]=[];
    if(p?.cube!==undefined)selected=s.selection;
    else if(p){
      const branch=new Set(m.branch(p.bone));
      selected=m.cubes.filter(c=>branch.has(c.bone));
    }
    const direct=p&&p.cube===undefined?selected.reduce((n,part)=>n+(part.bone===p.bone?24:0),0):selected.length*24;
    lines.start(direct);
    children.start(selected.length*24-direct);
    for(const part of selected) {
      if(b.invisible(part))continue;
      const buffer=p&&p.cube===undefined&&part.bone!==p.bone?children:lines;
      drawBox(buffer,b.mesh.geometry,slot(m,part)*24,b.mesh.matrixWorld);
    }
    finishOutline(direct);
  }
  const highlighted:Mesh[]=[];
  const cuboids=(mesh:Mesh)=>!mesh.geometry.userData.extruded && mesh.geometry.getAttribute('position').count%24===0;
  function drawJoint(joint?:Group) {
    // Read the original pivot-local pick meshes, even when the render pass
    // combines them into a single GPU draw. Playback skips this work.
    let count=0,direct=0;
    joint?.updateWorldMatrix(true,true);
    joint?.traverseVisible(child=>{
      if (!(child instanceof Mesh))return;
      const n=cuboids(child)?child.geometry.getAttribute('position').count:24;
      highlighted.push(child);
      if(child.parent===joint)direct+=n;
      else count+=n;
    });
    lines.start(direct);
    children.start(count);
    for(const mesh of highlighted) {
      const buffer=mesh.parent===joint?lines:children;
      if(!cuboids(mesh)) {
        // Extruded textures have an arbitrary number of contour quads.
        if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
        const {min,max}=mesh.geometry.boundingBox!;
        for(const i of boxEdges)buffer.push(tmp.set(i&4?min.x:max.x,i&2?min.y:max.y,
          ((i>>2)^(i&1))?min.z:max.z).applyMatrix4(mesh.matrixWorld));
        continue;
      }
      const n=mesh.geometry.getAttribute('position').count;
      for(let i=0;i<n;i+=24)drawBox(buffer,mesh.geometry,i,mesh.matrixWorld);
    }
    highlighted.length=0;
    finishOutline(direct);
  }
  function update(next:Camera,nodes?:Map<string,Group>) {
    camera=next;
    const s=state!,m=s.model,p=s.selection.at(-1);
    node=s.bone?nodes?.get(s.bone):undefined;
    if(m&&batch)drawSelection(s,batch);
    else drawJoint(s.animation?.playing?undefined:node);
    bones.clear();
    const count=s.skeleton?(m?.bones.length??nodes?.size??0):0;
    sticks.start(2*count);points.start(count);
    if(count){
      if(m&&batch)for(const i of m.order) {
        if(batch.invisible({bone:i})) continue;
        const joint=xyz(batch.bone(i).pivot).applyMatrix4(batch.matrices[i]).applyMatrix4(batch.mesh.matrixWorld);
        bones.set(m.bones[i].name,joint);
      }
      else if(nodes)for(const [name,n] of nodes)bones.set(name,n.getWorldPosition(new Vector3()));
      for(const [name,v] of bones) {
        const parent=m?m.bones[m.names.get(name)!].parent:nodes?.get(name)?.parent?.name;
        const other=parent&&bones.get(parent);
        points.push(v);
        if(other){sticks.push(v);sticks.push(other);}
      }
    }
    points.finish();sticks.finish();
    if(s.locked || s.tool==='select' || (!m&&!node) || (m&&(!p||batch!.invisible(p)))) {
      widget?.sync(tmp,identity,false,false);
      return;
    }
    const g=gizmo();
    g.tool(s.tool==='rotation'?'rotate':s.tool==='scale'?'scale':'translate',s.local);
    g.update();
    if(!g.dragging || s.tool==='position'||s.tool==='pivot') {
      const f=m?modelFrame(s,batch!,p!):jointFrame(node!,!s.animation?.target.path);
      if(g.dragging)g.alignTranslation(f.position);
      else g.sync(f.position,f.orientation,true,false);
    }
  }
  function click(x:number,y:number,extend:boolean) {
    if(skipClick){skipClick=false;return true;}
    if(!state||!camera||widget?.dragging)return false;
    const rect=canvas.getBoundingClientRect();
    const point=new Vector2(2*(x-rect.left)/rect.width-1,1-2*(y-rect.top)/rect.height);
    let nearest='',best=9;
    for(const [name,v] of bones) {
      tmp.copy(v).project(camera);
      const distance=Math.hypot((tmp.x-point.x)*rect.width/2,(tmp.y-point.y)*rect.height/2);
      if(distance<best){nearest=name;best=distance;}
    }
    if(nearest){
      if(state.model)state.pick({bone:state.model.names.get(nearest)!});
      else state.animation?.selectBone(nearest,state.tool==='select'||state.tool==='pivot'?undefined:state.tool);
      return true;
    }
    if(!state.model||!batch)return false;
    const hit=batch.pick(camera,point);
    if(hit && state.frozen.has(keyOf(hit.part))) return true;
    state.pick(hit?.part,extend,hit?.face);
    return true;
  }
  function dispose() {
    theme.disconnect();
    canvas.parentElement?.removeEventListener('pointerdown',clearClick,true);
    widget?.dispose();batch?.dispose();
    lines.dispose();children.dispose();sticks.dispose();points.dispose();
  }
  return {prepare,update,click,pan,move,reset,frameJoint,setImage,dispose,cancel:()=>widget?.end(false)};
}
