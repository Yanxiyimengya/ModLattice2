import {BoxGeometry,EdgesGeometry,GridHelper,Group,HemisphereLight,LineBasicMaterial,LineSegments,
  Mesh,MeshStandardMaterial,OrthographicCamera,Raycaster,Scene,Vector2,Vector3,WebGLRenderer,DirectionalLight} from 'three';
import type {Box} from '../../../electron/platforms/bedrock/native/voxel';
import {faceGrips} from './voxelHandles';
import type {View} from '../previewCamera';

// Voxel coordinates are measured in pixels from a corner. They never go
// through the geometry origin, UV, bone or item-display transforms.
export function voxelView(canvas:HTMLCanvasElement) {
  const renderer=new WebGLRenderer({canvas,antialias:true,alpha:true});
  const scene=new Scene(),camera=new OrthographicCamera(-1,1,1,-1,.1,400);
  const grid=new GridHelper(16,16,0x839aa8,0x839aa8);
  grid.position.set(8,-.03,8);
  grid.material.transparent=true;
  grid.material.opacity=.43;
  const unit=new BoxGeometry(1,1,1),wire=new EdgesGeometry(unit);
  const guideInk=new LineBasicMaterial({color:0x92a4b5,transparent:true,opacity:.62});
  const ink=new LineBasicMaterial({color:0x294c54,transparent:true,opacity:.72});
  const hot=new LineBasicMaterial({color:0xffd08b,depthTest:false,transparent:true,opacity:.88});
  const normal=new MeshStandardMaterial({color:0x5eaaa9,roughness:.86,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:2});
  const selected=normal.clone();
  selected.color.setHex(0xe89542);
  const guide=new LineSegments(wire,guideInk);
  guide.scale.setScalar(16);
  guide.position.setScalar(8);
  const light=new DirectionalLight(0xfff5df,2.1);
  light.position.set(8,14,5);
  const group=new Group();
  scene.add(group,guide,grid,light,new HemisphereLight(0xf1fafb,0xb8c6db,1.8));
  const center=new Vector3(8,8,8);
  const meshes:Mesh[]=[];
  const ray=new Raycaster();
  let span=16;
  function set(boxes:(Box|undefined)[],index:number,hold=false) {
    group.clear();
    meshes.length=0;
    const low=new Vector3(),high=new Vector3(16,16,16);
    boxes.forEach((b,i)=>{
      if (!b) return;
      const min=new Vector3(...b.min),max=new Vector3(...b.max);
      low.min(min);
      high.max(max);
      const mesh=new Mesh(unit,i===index?selected:normal);
      mesh.position.addVectors(min,max).multiplyScalar(.5);
      mesh.scale.subVectors(max,min);
      mesh.userData.index=i;
      mesh.renderOrder=i===index?1:0;
      const outline=new LineSegments(wire,i===index?hot:ink);
      outline.renderOrder=i===index?5:2;
      mesh.add(outline);
      meshes.push(mesh);
      group.add(mesh);
    });
    if(hold)return;
    center.addVectors(low,high).multiplyScalar(.5);
    span=high.distanceTo(low)*1.09;
  }
  function draw({pitch,yaw,zoom}:View) {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if (!w||!h) return;
    const scale=Math.min(window.devicePixelRatio,2);
    if (canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale))
      renderer.setSize(Math.round(w*scale),Math.round(h*scale),false);
    camera.right=span*w/(2*Math.min(w,h)*zoom);
    camera.top=camera.right*h/w;
    camera.left=-camera.right;
    camera.bottom=-camera.top;
    camera.updateProjectionMatrix();
    const c=Math.cos(yaw),s=Math.sin(yaw),v=Math.sin(pitch),u=Math.cos(pitch);
    camera.position.set(s*u,v,c*u).multiplyScalar(150).add(center);
    camera.up.set(-s*v,u,-c*v);
    camera.lookAt(center);
    renderer.render(scene,camera);
  }
  function pick(x:number,y:number) {
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera(new Vector2((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2),camera);
    return ray.intersectObjects(meshes,false)[0]?.object.userData.index as number|undefined;
  }
  function dispose() {
    for (const obj of [unit,wire,guideInk,ink,hot,normal,selected,grid.material,grid.geometry]) obj.dispose();
    renderer.dispose();
  }
  function grips(box:Box){
    return faceGrips(box,p=>{
      const v=new Vector3(...p).project(camera);
      return [(v.x+1)*canvas.clientWidth/2,(1-v.y)*canvas.clientHeight/2];
    });
  }
  return {set,draw,pick,dispose,grips};
}
