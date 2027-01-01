import {Box3,Matrix4,Vector3} from 'three';
import type {Element} from '../../../electron/platforms/bedrock/blocks/projectIcon';

// Corners, hit tests and outlines all use the same pivot and optional
// perpendicular rescale. Coordinates here are in sixteenths of a block.
const transforms=new WeakMap<Element,Matrix4>();
export function elementTransform(part:Element){
  const r=part.rotation;
  if(!r?.angle)return;
  const cached=transforms.get(part);
  if(cached)return cached;
  const axis=new Vector3().setComponent('xyz'.indexOf(r.axis),1);
  const rad=r.angle*Math.PI/180;
  const pivot=new Vector3(...r.origin);
  const transform=new Matrix4().makeRotationAxis(axis,rad);
  if(r.rescale){
    const scale=1/Math.cos(rad);
    transform.scale(new Vector3().setScalar(scale).setComponent('xyz'.indexOf(r.axis),1));
  }
  const offset=pivot.clone().applyMatrix4(transform);
  transform.setPosition(pivot.sub(offset));
  transforms.set(part,transform);
  return transform;
}
export function elementBounds(parts:Element[]){
  const bounds=new Box3();
  for(const part of parts){
    const box=new Box3(new Vector3(...part.from),new Vector3(...part.to));
    const transform=elementTransform(part);
    bounds.union(transform?box.applyMatrix4(transform):box);
  }
  return bounds;
}
