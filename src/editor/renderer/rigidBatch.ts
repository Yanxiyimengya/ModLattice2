import {
  BufferAttribute, BufferGeometry, Group, Matrix3, Matrix4, Mesh, MeshDepthMaterial,
  MeshStandardMaterial, RGBADepthPacking, type Camera, type Material,
} from 'three';

// Bedrock vertices have exactly one owner. Keep their original pivot-space
// coordinates and use the same per-mesh matrices as Three, including the
// inverse transpose for nested nonuniform scales. No per-frame vertex uploads.
function pack(parts: Mesh[], source: MeshStandardMaterial) {
  const count = 2 ** Math.ceil(Math.log2(parts.length));
  const world = new Float32Array(count * 16);
  const view = new Float32Array(count * 16);
  const normals = new Float32Array(count * 9);
  const mv = new Matrix4(), normal = new Matrix3();
  function update(camera: Camera, shadow: boolean) {
    for (let i=0; i<parts.length; i++) {
      const matrix = parts[i].matrixWorld;
      mv.multiplyMatrices(camera.matrixWorldInverse, matrix).toArray(view, i*16);
      if (!shadow) {
        matrix.toArray(world, i*16);
        normal.getNormalMatrix(mv).toArray(normals, i*9);
      }
    }
  }

  const vertices = parts.reduce((n,m) => n+m.geometry.attributes.position.count,0);
  const indices = parts.reduce((n,m) => n+m.geometry.index!.count,0);
  const geometry = new BufferGeometry();
  const owners = new Uint8Array(vertices);
  const index = vertices < 65535 ? new Uint16Array(indices) : new Uint32Array(indices);
  for (const name of ['position','normal','uv']) {
    const size = name==='uv' ? 2 : 3;
    const buffer = new Float32Array(vertices*size);
    let offset=0;
    for (const part of parts) {
      const values = part.geometry.attributes[name].array;
      buffer.set(values,offset);
      offset+=values.length;
    }
    geometry.setAttribute(name,new BufferAttribute(buffer,size));
  }
  let vertex=0, at=0;
  for (const [i,part] of parts.entries()) {
    const n = part.geometry.attributes.position.count;
    owners.fill(i,vertex,vertex+n);
    const values = part.geometry.index!.array;
    for (let j=0;j<values.length;j++) index[at++]=values[j]+vertex;
    vertex+=n;
  }
  geometry.setAttribute('rigIndex',new BufferAttribute(owners,1));
  geometry.setIndex(new BufferAttribute(index,1));

  const color = source.clone();
  const depth = new MeshDepthMaterial({depthPacking:RGBADepthPacking});
  for (const material of [color,depth]) {
    material.customProgramCacheKey = () => 'rigid-'+count;
    material.onBeforeCompile = (shader,renderer) => {
      if (material===color) source.onBeforeCompile(shader,renderer);
      shader.uniforms.rigWorld = {value:world};
      shader.uniforms.rigView = {value:view};
      shader.uniforms.rigNormal = {value:normals};
      // The standard and depth shaders share the projection chunk. Substitute
      // inside main only, leaving Three's built-in uniform declarations intact.
      shader.vertexShader = shader.vertexShader.replace('void main() {', `
        attribute float rigIndex;
        uniform mat4 rigWorld[${count}], rigView[${count}];
        uniform mat3 rigNormal[${count}];
        void main() {
        #define modelMatrix rigWorld[int(rigIndex)]
        #define modelViewMatrix rigView[int(rigIndex)]
        #define normalMatrix rigNormal[int(rigIndex)]
      `);
    };
  }
  const mesh = new Mesh(geometry,color);
  mesh.customDepthMaterial=depth;
  mesh.castShadow=mesh.receiveShadow=true;
  // Pivots move outside the packed vertex bounds on every sample.
  mesh.frustumCulled=mesh.matrixAutoUpdate=false;
  mesh.onBeforeRender=(_renderer,_scene,camera)=>update(camera,false);
  mesh.onBeforeShadow=(_renderer,_scene,_camera,shadow)=>update(shadow,true);
  return {
    mesh, bytes: vertices*33+index.byteLength+world.byteLength+view.byteLength+normals.byteLength,
    dispose() { mesh.removeFromParent(); geometry.dispose(); color.dispose(); depth.dispose(); },
  };
}

export function rigidBatch(root:Group, items:{mesh:Mesh; studio:Material|Material[]}[], uniforms:number) {
  // Reserve room for built-in transforms, lighting and shadow uniforms.
  const capacity = [64,32,16,8].find(n => n*11+96<=uniforms);
  const source = items[0]?.studio;
  if (!capacity || items.length<6 || !(source instanceof MeshStandardMaterial) || source.transparent ||
      items.some(m=>m.studio!==source)) return;
  const groups: ReturnType<typeof pack>[] = [];
  for (let i=0;i<items.length;i+=capacity) {
    groups.push(pack(items.slice(i,i+capacity).map(m=>m.mesh),source));
  }
  let active=false;
  return {
    bytes:groups.reduce((sum,g)=>sum+g.bytes,0),
    wireframe(value:boolean) { for (const {mesh} of groups) mesh.material.wireframe=value; },
    enable(value:boolean) {
      if (active===value) return;
      active=value;
      // The originals remain in the hierarchy for precise raycasts, pivots
      // and highlights. Only the camera and shadow pass skip their layer.
      for (const {mesh} of items) mesh.layers.set(active ? 1 : 0);
      for (const {mesh} of groups) {
        if (active) root.add(mesh);
        else mesh.removeFromParent();
      }
    },
    dispose() { for (const group of groups) group.dispose(); },
  };
}
