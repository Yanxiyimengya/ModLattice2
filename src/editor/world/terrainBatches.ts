import * as T from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {terrainSlots} from './terrainMaterials';

// Rebuild and pick by individual chunk. Only batch the GPU draws of tiny,
// single-pass surfaces. Complex terrain keeps its finer frustum culling,
// transparent geometry keeps its sorting, and empty regions cost no draw.
export class TerrainBatches {
  private batches=new Map<number,T.Mesh>();

  update(scene:T.Scene,chunks:Map<number,T.Mesh>,dirty:Set<number>,material:T.Material){
    const groups=new Set<number>();
    // Keys pack X in the upper bits and Z in the lower twelve bits.
    for(const key of dirty)groups.add(key&~((3<<12)|3));
    for(const base of groups){
      const old=this.batches.get(base);
      if(old){
        old.removeFromParent();
        old.geometry.dispose();
        this.batches.delete(base);
      }
      const small:T.Mesh[]=[];
      for(let dx=0;dx<4;dx++)for(let dz=0;dz<4;dz++){
        const mesh=chunks.get(base+(dx<<12)+dz);
        if(!mesh)continue;
        const {groups,index}=mesh.geometry;
        if(groups.length===1&&groups[0].materialIndex===terrainSlots.standard&&index&&index.count<=192)
          small.push(mesh);
        else if(!mesh.parent)scene.add(mesh);
      }
      const packed=small.length>1?mergeGeometries(small.map(m=>m.geometry)):null;
      if(!packed){
        for(const m of small)if(!m.parent)scene.add(m);
        continue;
      }
      for(const m of small)if(m.parent){
        m.removeFromParent();
        m.geometry.dispose(); // release previous GL allocation, retain CPU attributes
      }
      const batch=new T.Mesh(packed,material);
      batch.matrixAutoUpdate=false;
      batch.castShadow=batch.receiveShadow=true;
      this.batches.set(base,batch);
      scene.add(batch);
    }
  }
  dispose(){
    for(const mesh of this.batches.values()){
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.batches.clear();
  }
}
