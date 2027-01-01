import { Color, DoubleSide, Mesh, PlaneGeometry, Scene, ShaderMaterial } from 'three';
import { smooth, type View } from './previewCamera';

// Measure the line widths in screen pixels. Blend consecutive powers of two
// so the grid stays attached to the model as detail changes with zoom.
const fragmentShader = `
  varying vec2 coord;
  uniform float pixelRatio, unit, extent, strength, horizontal, vertical;
  uniform vec3 ink, xColor, yColor;

  float grid(vec2 p, vec2 derivative, float spacing) {
    vec2 dist = abs(fract(p / spacing + .5) - .5) * spacing / derivative;
    return 1. - smoothstep(.05, .92, min(dist.x, dist.y));
  }

  void main() {
    vec2 dx = dFdx(coord), dy = dFdy(coord);
    vec2 width = max(sqrt(dx*dx + dy*dy) * pixelRatio, vec2(.000001));
    float level = max(0., log2(13. * max(width.x, width.y) / unit));
    float stepSize = unit * exp2(floor(level));
    float t = smoothstep(.0, 1., fract(level));
    float fine = mix(grid(coord, width, stepSize), grid(coord, width, stepSize * 2.), t);
    float coarse = mix(grid(coord, width, stepSize * 4.), grid(coord, width, stepSize * 8.), t);
    vec2 axis = 1. - smoothstep(vec2(.28), vec2(1.05), abs(coord) / width);
    axis *= vec2(vertical, horizontal);
    float fade = 1. - smoothstep(.28, 1., length(coord) / extent);
    float alpha = max((fine * .13 + coarse * .16) * strength, max(axis.x, axis.y) * .82);
    vec3 rgb = mix(ink, xColor, min(1., axis.y * 2.));
    rgb = mix(rgb, yColor, min(1., axis.x * 2.));
    gl_FragColor = vec4(rgb, fade * alpha);
    #include <colorspace_fragment>
  }
`;

export function previewGrid(scene: Scene) {
  const geometry = new PlaneGeometry(160, 160);
  const red = new Color('#ff6471'), green = new Color('#71ce68'), blue = new Color('#509cff');
  function plane() {
    const material = new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true,
      uniforms: {
        ink: { value: new Color('#97a2b1') }, xColor: { value: red }, yColor: { value: blue },
        pixelRatio: { value: 1 }, unit: { value: 1 }, extent: { value: 1 },
        strength: { value: 1 }, horizontal: { value: 1 }, vertical: { value: 1 },
      },
      vertexShader: `
        varying vec2 coord;
        void main() {
          coord = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }
      `,
      fragmentShader,
    });
    const mesh = new Mesh(geometry, material);
    mesh.renderOrder = -2;
    scene.add(mesh);
    return mesh;
  }
  const ground = plane(), upright = plane();
  ground.rotation.x = -Math.PI / 2;
  upright.material.uniforms.yColor.value = green;

  function update(view: View, base: number, unit: number, pixelRatio: number, enabled: boolean, elevation: number, origin?:{x:number;z:number}) {
    const height = Math.abs(Math.sin(view.pitch));
    const opacity = enabled ? 1 - smooth(.05, .75, view.blend) : 0;
    // In front and side views the ground is edge-on. Show the corresponding
    // vertical plane instead, retaining the same origin and grid spacing.
    const side = view.ortho * (1 - smooth(0, .22, height));
    const floor = opacity * smooth(.015, .18, Math.abs(elevation));
    upright.rotation.y = view.yaw;
    upright.material.uniforms.xColor.value = Math.abs(Math.sin(view.yaw)) > .707 ? blue : red;
    for (const mesh of [ground, upright]) {
      mesh.position.set(origin?.x??0,base,origin?.z??0);
      const u = mesh.material.uniforms;
      u.unit.value = unit;
      u.pixelRatio.value = pixelRatio;
      u.extent.value = Math.max(5, 10 / view.zoom);
      u.strength.value = u.horizontal.value = mesh === ground ? floor : side * opacity;
      u.vertical.value = mesh === ground ? floor : opacity * (1 - smooth(.86, 1, height));
      mesh.visible = u.vertical.value > 0;
    }
  }
  function dispose() {
    geometry.dispose();
    ground.material.dispose();
    upright.material.dispose();
  }
  return { update, dispose };
}
