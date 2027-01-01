import { type Molang, object } from './molang';
import { timedEntries } from './appearance';

type Action = () => void;
const noop = () => {};

// Compile the native action tree once. Event side effects stay inside this simulation.
export function compileEvents(definitions: unknown, vm: Molang) {
  let nodes = 0, fired = 0, allowed = 0;
  const actions = new Map<string, Action>();
  function items(value: unknown): unknown[] {
    if (!Array.isArray(value)) return [];
    if (value.length > 32) vm.warn('budget');
    return value.slice(0, 32);
  }
  function compile(raw: unknown, depth = 0): Action {
    if (++nodes > 256 || depth >= 8) {
      vm.warn('budget');
      return noop;
    }
    const node = object(raw);
    const expression = vm.compile(node.expression);
    const sequence = items(node.sequence).map(item => compile(item, depth + 1));
    let total = 0;
    const choices = items(node.randomize).map(item => {
      const { weight } = object(item);
      total += Math.max(0, typeof weight === 'number' ? weight : 1);
      return { upper: total, run: compile(item, depth + 1) };
    });
    for (const name of ['sound_effect', 'particle_effect', 'log']) {
      if (name in node) vm.warn('events.' + name);
    }
    return () => {
      if (--allowed < 0) {
        vm.warn('budget');
        return;
      }
      expression();
      for (const run of sequence) run();
      if (total > 0) {
        const choice = vm.random() * total;
        for (const { upper, run } of choices) if (choice < upper) { run(); break }
      }
    };
  }
  const entries = Object.entries(object(definitions));
  if (entries.length > 128) vm.warn('budget');
  for (const [key, node] of entries.slice(0, 128)) actions.set(key, compile(node));
  function trigger(raw: unknown): Action {
    if (raw === undefined) return noop;
    const list = (Array.isArray(raw) ? items(raw) : [raw]).map(key => {
      const run = typeof key === 'string' && actions.get(key);
      if (run) return run;
      vm.warn('events.' + (typeof key === 'string' ? key : '?'));
      return noop;
    });
    return () => {
      for (const run of list) {
        if (allowed <= 0) { vm.warn('budget'); break }
        fired++;
        run();
      }
    };
  }
  function lifecycle(source: unknown) {
    const events = object(source);
    if (events.travel_distance_events || events.looping_travel_distance_events) vm.warn('travel_distance_events');
    const timeline = timedEntries(events.timeline, vm).map(({ at, item }) => ({ at, run: trigger(item) }));
    return {
      create: trigger(events.creation_event),
      expire: trigger(events.expiration_event),
      advance(previous: number, current: number) {
        for (const stop of timeline) {
          if (stop.at > current + 1e-9 || allowed < 0) break;
          if (stop.at > previous + 1e-9) stop.run();
        }
      },
    };
  }
  return {
    lifecycle, trigger,
    reset() { fired = 0; allowed = 8192 },
    beginTick() { allowed = 8192 },
    get fired() { return fired },
  };
}
