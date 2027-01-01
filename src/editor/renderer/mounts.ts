import { failure } from '../../../electron/i18n';
import { Box3, Group, Matrix4, Vector3 } from 'three';
import type { unpack } from '../geometry';
import type { player } from './player';
import type { Limb } from './skin';
import { display, firstGrip, rotation, type Hand, type Presentation } from './pose';

type Asset = ReturnType<typeof unpack>;
type Rig = ReturnType<typeof player>;
const unit = (factor: number) => new Matrix4().makeScale(factor, factor, factor);
export function attachGear(model: Asset, rig: Rig, fallback?: Limb) {
  const reset: (() => void)[] = [];
  const names = new Map(Array.from(rig.joints.keys(), (limb) => [limb.toLowerCase(), limb]));
  for (const { node, info } of model.bones) {
    // Literal names only. Expressions from a resource pack never run here.
    const normalize = (s: string) => s.replace(/['"_ ]/g, '').toLowerCase();
    const binding = normalize(info.binding ?? '');
    const bySlot = binding==='q.itemslottobonename(context.itemslot)' || binding==='query.itemslottobonename(context.itemslot)';
    const limb = (bySlot ? fallback : names.get(binding)) ?? names.get(normalize(info.name));
    if (!limb) continue;
    const parent = node.parent!,
      position = node.position.clone();
    const anchor = new Group();
    anchor.scale.setScalar(1 / 16);
    anchor.rotation.x = Math.PI;
    rig.joints.get(limb)!.add(anchor);
    anchor.add(node);
    node.position.setScalar(0);
    reset.push(() => {
      parent.add(node);
      node.position.copy(position);
      anchor.removeFromParent();
    });
  }
  if (!reset.length && fallback) {
    const anchor = new Group();
    anchor.scale.setScalar(1 / 16);
    anchor.rotation.x = Math.PI;
    rig.joints.get(fallback)!.add(anchor);
    anchor.add(model.root);
    reset.push(() => {
      model.root.removeFromParent();
      anchor.removeFromParent();
    });
  }
  return { matched: reset.length, detach: () => reset.forEach((fn) => fn()) };
}

export function framing(asset: Asset) {
  const box = new Box3().setFromObject(asset.root);
  const span = box.getSize(new Vector3());
  const size = Math.max(span.x, span.y, span.z);
  if (!(size > 0) || !Number.isFinite(size)) throw failure('preview.modelSize');
  const center = box.getCenter(new Vector3());
  // The inventory fallback for a model without an icon is a fitted thumbnail.
  // Only native blocks have a known bottom-centred 16-unit coordinate frame.
  const natural = asset.shape === 'block' ? 16 : size;
  const origin = asset.shape === 'block' ? new Vector3(0, 8, 0) : center;
  const local = new Matrix4()
    .makeTranslation(0.5, 0.5, 0.5)
    .multiply(unit(1 / natural))
    .multiply(new Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
  const fit = unit(2 / size).multiply(new Matrix4().makeTranslation(-center.x, -center.y, -center.z));
  const worldRadius =
    asset.shape === 'block'
      ? Math.hypot(
          Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
          Math.max(Math.abs(box.min.y - 8), Math.abs(box.max.y - 8)),
          Math.max(Math.abs(box.min.z), Math.abs(box.max.z))
        ) / 8
      : 0;
  // Native attachables don't carry Java display translations. Place an explicit
  // grip locator (editor convention) or bound pivot at the palm. Absent either,
  // center a free-standing model so e.g. chest armour won't hover above the hand.
  function grip(hand: Hand) {
    if (asset.sprite || asset.shape === 'block') return;
    const socket = Array.from(asset.sockets.values()).find((s) => /^(grip|handle)$/i.test(s.name));
    const bound = asset.bones.find(({ info }) => {
      const name = info.binding?.replace(/['" ]/g, '').toLowerCase();
      return (
        name === hand + 'item' ||
        name === 'q.item_slot_to_bone_name(context.item_slot)' ||
        name === 'query.item_slot_to_bone_name(context.item_slot)'
      );
    });
    const anchor = socket ?? bound?.node;
    const offset = anchor
      ? anchor.matrixWorld.clone().invert()
      : new Matrix4().makeTranslation(-center.x, -center.y, -center.z);
    return { transform: unit(1 / 16).multiply(offset), fallback: !anchor };
  }
  return {
    local,
    fit,
    base: -span.y / size - 0.04,
    step: 2 / size,
    worldRadius,
    radius: span.length() / size,
    right: grip('right'),
    left: grip('left'),
  };
}
export function mount(
  target: Group,
  asset: Asset | undefined,
  frame: ReturnType<typeof framing> | undefined,
  rig: Rig | undefined,
  options: Presentation,
  lower = 0
) {
  const { preset, hand = 'right', swing = 0 } = options;
  const pose = target.matrix.identity();
  if (preset === 'third' || preset === 'wear')
    rig!.pose(preset === 'third' && asset ? hand : undefined, options.outer, swing);
  if (!asset || !frame) return;
  const grip = frame[hand]?.transform;
  if (preset === 'third') {
    rig!.grip.add(target);
    if (grip)
      pose
        .copy(rotation(0, 180, 0))
        .multiply(rotation(-90, 0, 0))
        .multiply(grip);
    else pose.copy(display(asset.shape, 'third', hand, asset.handTransforms)).multiply(frame.local);
  } else if (preset === 'first') {
    pose.copy(firstGrip(hand, swing, lower));
    if (grip)
      pose
        .multiply(rotation(-10, hand === 'right' ? -30 : 30, 0))
        .multiply(unit(0.5))
        .multiply(grip);
    else pose.multiply(display(asset.shape, 'first', hand, asset.handTransforms)).multiply(frame.local);
  } else if (preset === 'inventory') {
    pose.copy(display(asset.shape, 'inventory', hand)).multiply(frame.local);
  } else if (preset === 'world' && asset.shape === 'block') {
    pose.makeTranslation(0, -1, 0).multiply(unit(1 / 8));
  } else if (preset === 'wear') {
    // Shared humanoid bones are reparented individually. Unmatched details
    // remain in the authored neutral body space (feet at Y=0).
    pose.makeTranslation(0, -1, 0).multiply(unit(1 / 16));
  } else pose.copy(frame.fit);
  target.matrixWorldNeedsUpdate = true;
}
