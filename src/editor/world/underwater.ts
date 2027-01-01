import * as T from 'three';

// Optional first-person layer from the local Java reference. Fog and water
// geometry are independent of this pass. No generated substitute is drawn.
export class UnderwaterLayer {
  private material=new T.ShaderMaterial({
    transparent:true,depthTest:false,depthWrite:false,
    uniforms:{image:{value:null as T.Texture|null},shift:{value:new T.Vector2()},light:{value:1}},
    vertexShader:`
      varying vec2 coord;
      uniform vec2 shift;
      void main(){
        coord=4.*vec2(1.-uv.x,1.-uv.y)+shift;
        gl_Position=vec4(position.xy,0.,1.);
      }
    `,
    fragmentShader:`
      varying vec2 coord;
      uniform sampler2D image;
      uniform float light;
      void main(){
        gl_FragColor=texture2D(image,coord);
        #include <colorspace_fragment>
        gl_FragColor*=vec4(vec3(light),.1);
      }
    `
  });
  readonly mesh=new T.Mesh(new T.PlaneGeometry(2,2),this.material);
  constructor(){
    this.mesh.visible=false;
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=1000;
  }
  art(image?:HTMLImageElement){
    const slot=this.material.uniforms.image;
    slot.value?.dispose();slot.value=null;
    if(!image)return;
    const t=slot.value=new T.Texture(image);
    t.flipY=false;t.colorSpace=T.SRGBColorSpace;
    t.wrapS=t.wrapT=T.RepeatWrapping;
    t.magFilter=t.minFilter=T.NearestFilter;
    t.generateMipmaps=false;t.needsUpdate=true;
  }
  update(immersed:boolean,look:T.Vector3,light:number){
    const u=this.material.uniforms;
    this.mesh.visible=immersed&&!!u.image.value;
    if(!this.mesh.visible)return;
    const unit=180/(64*Math.PI);
    u.shift.value.set(-Math.atan2(-look.x,look.z)*unit,-Math.asin(T.MathUtils.clamp(look.y,-1,1))*unit);
    u.light.value=T.MathUtils.clamp(light,0,1);
  }
  dispose(){
    this.art();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}
