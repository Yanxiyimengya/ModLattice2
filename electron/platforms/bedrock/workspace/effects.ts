// This is ordinary project source, checked by both compilers and editable by the author.
export const sockets=['head','body','back','rightHand','leftHand','rightFoot','leftFoot'] as const;
export const effectGuide={
  create:'content_create(kind=entity,effect={ticks:60,radius:4,material:"cutout"}), artwork_import(target=entity id,folder,virtualFolder)',
  module:'script_create(id=effects,preset=effects). Import {playEffect} from "./effects.js".',
  call:'playEffect(player, "mod:flash", {socket:"rightHand", ticks:30, frame:19, onFrame:hit, animation:"animation.mod.player.cast", trail:"mod:spark", debug:true})',
  sockets:[...sockets],materials:['cutout','translucent','emissive'],
  animation:'Animation collection animation.<namespace>.player.<clip>. One shot, head body rightarm leftarm rightleg leftleg. Use player.playAnimation(id).',
  limits:'Java uses player model transforms. Bedrock follows body yaw and estimated socket offsets. Match the entity lifetime to the longest call. Main camera head attachment hidden on Java.',
  trace:'runtime_inspect reads captured events. Java client rendering trace requires ML_TRACE=1 on the host.'
};
export const effectSource=`import { system } from "@minecraft/server";

function point(player, socket) {
  const pos = player.location;
  const yaw = player.getRotation().y * Math.PI / 180;
  const right = socket === "rightHand" || socket === "rightFoot";
  const left = socket === "leftHand" || socket === "leftFoot";
  const foot = socket === "rightFoot" || socket === "leftFoot";
  const side = (right ? -1 : left ? 1 : 0) * (foot ? 0.13 : 0.36);
  const front = socket === "back" ? -0.24 : foot ? 0 : 0.14;
  const height = foot ? 0.08 : socket === "head" ? 1.62 : right || left ? 0.94 : 1.2;
  return {x: pos.x + side * Math.cos(yaw) - front * Math.sin(yaw),
    y: pos.y + height - (player.isSneaking ? 0.22 : 0),
    z: pos.z + side * Math.sin(yaw) + front * Math.cos(yaw)};
}

export function playEffect(player, type, options) {
  const socket = options.socket === undefined ? "body" : options.socket;
  const ticks = options.ticks === undefined ? 30 : options.ticks;
  const frame = options.frame === undefined ? 0 : options.frame;
  const onFrame = options.onFrame;
  if (!${JSON.stringify(sockets)}.includes(socket) || typeof ticks !== "number" || ticks % 1 !== 0 || ticks < 1 || ticks > 12000 ||
      typeof frame !== "number" || frame % 1 !== 0 || frame < 0 || frame >= ticks) throw new Error("Invalid effect timing or socket");
  const dimension = player.dimension;
  const fx = dimension.spawnEntity(type, point(player, socket));
  const id = fx.id;
  const start = system.currentTick;
  let fired = false;
  let done = false;
  let job;
  function trace(stage) {
    if (options.debug) console.warn("[MLFX] " + stage + " " + id + " " + type + " " + (system.currentTick - start));
  }
  function stop() {
    if (done) return;
    done = true;
    if (job !== undefined) system.clearRun(job);
    if (fx.isValid) fx.remove();
    trace("stop");
  }
  function update() {
    try {
      if (!player.isValid || player.dimension.id !== dimension.id || !fx.isValid) { stop(); return; }
      const health = player.getComponent("minecraft:health");
      if (health && health.currentValue <= 0) { stop(); return; }
      const age = system.currentTick - start;
      const pos = point(player, socket);
      fx.teleport(pos, {rotation:{x:0,y:player.getRotation().y}});
      if (!fired && age >= frame && onFrame) {
        fired = true;
        trace("frame");
        onFrame(player, fx);
      }
      if (options.trail && age % 2 === 0) dimension.spawnParticle(options.trail, pos);
      if (age >= ticks) stop();
    } catch (error) { trace("error"); stop(); throw error; }
  }
  try {
    if (!fx.addTag("mlfx:" + socket + ":" + player.id)) throw new Error("Cannot bind effect");
    if (options.animation) player.playAnimation(options.animation);
    trace("start");
    job = system.runInterval(update, 1);
    update();
  } catch (error) { stop(); throw error; }
  return stop;
}
`;
