import { formats } from '../compatibility/bedrock';
// One plain, finite emitter. The texture is a local, tintable white square.
export function particleDocument(identifier:string,fields:import('../bedrock').CreateInput['particle']={}) {
  return {
    format_version: formats.particle,
    particle_effect: {
      description: {
        identifier,
        basic_render_parameters: {
          material: 'particles_blend',
          texture: fields.texture??'textures/particle/' + identifier.split(':')[0] + '_ml_white',
        },
      },
      components: {
        'minecraft:emitter_rate_steady': { spawn_rate: 8, max_particles: 16 },
        'minecraft:emitter_lifetime_once': { active_time: 2 },
        'minecraft:emitter_shape_point': { offset: [0, 0, 0], direction: [0, 1, 0] },
        'minecraft:particle_lifetime_expression': { max_lifetime: fields.lifetime??1 },
        ...(fields.color&&{'minecraft:particle_appearance_tinting':{color:fields.color}}),
        'minecraft:particle_initial_speed': 1,
        'minecraft:particle_motion_dynamic': {},
        'minecraft:particle_appearance_billboard': {
          size: [0.04, 0.04], facing_camera_mode: 'rotate_xyz',
          uv: { texture_width: 16, texture_height: 16, uv: [0, 0], uv_size: [16, 16] },
        },
      },
    },
  };
}
