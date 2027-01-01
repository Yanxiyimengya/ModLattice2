import {BoxGeometry,EdgesGeometry,Group} from 'three';
import {LineSegments2} from 'three/examples/jsm/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/examples/jsm/lines/LineMaterial.js';
import {bounds,sizeOf,type Box} from './model';

// Inclusive local cells, just like a selection. The guide covers their outer
// faces and never participates in hit tests, shadows or the depth buffer.
export class EditOutline {
  readonly root=new Group();
  private readonly edges=new LineSegmentsGeometry();
  private readonly ink:LineMaterial[]=[];
  constructor(){
    const cube=new BoxGeometry(),wire=new EdgesGeometry(cube);
    this.edges.fromEdgesGeometry(wire);
    wire.dispose();cube.dispose();
    this.root.visible=false;
    // Keep the back edges legible without drawing a bright stripe through
    // solid blocks. Screen-space widths also work on high-DPI displays.
    for(const front of [false,true]){
      const material=new LineMaterial({
        color:0xffffff,linewidth:1.45,transparent:true,opacity:front ? .98 : .26,
        depthTest:front,depthWrite:false,toneMapped:false,fog:false,
        polygonOffset:front,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
      });
      this.ink.push(material);
      const lines=new LineSegments2(this.edges,material);
      lines.renderOrder=front?6.8:6.7;
      this.root.add(lines);
    }
  }
  set(box?:Box){
    this.root.visible=!!box;
    if(!box)return;
    const [lo]=bounds(box);
    this.root.scale.set(...sizeOf(box));
    this.root.position.set(...lo).addScaledVector(this.root.scale,.5);
  }
  dispose(){
    this.edges.dispose();
    for(const m of this.ink)m.dispose();
  }
}
