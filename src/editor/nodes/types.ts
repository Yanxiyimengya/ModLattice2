import type { IconName } from 'lattice-ui';

export interface Point { x: number; y: number }
export interface Rect extends Point { w: number; h: number }
export interface Camera extends Point { scale: number; width?: number; height?: number; fitted?: boolean }
export type Positions = Record<string, Point>;
export interface GraphOptions {
  grid: 'dots' | 'lines' | 'off';
  step: number;
  snap: boolean;
  minimap?: boolean;
}

// This is the entire serializable view. Its lifetime belongs to the host.
export interface GraphState { nodes?: Positions; view?: Camera; options?: GraphOptions }
type Attributes = Record<`data-${string}`, string | number>;
export interface GraphPort {
  id: string;
  side: 'in' | 'out';
  y?: number; // World units from the top of the node. Defaults to the center.
  label?: string;
  icon?: IconName;
  disabled?: boolean;
  class?: string;
  attrs?: Attributes;
}
export interface GraphNode {
  id: string;
  w: number;
  h: number;
  depth?: number;
  ports?: GraphPort[];
  class?: string;
  attrs?: Attributes;
}
export type Box = GraphNode & Point;
export interface Connection { from: string; out: string; to: string; input: string }
export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  out?: string;
  input?: string;
  title?: string;
  tag?: string;
  tone?: 'muted' | 'warning' | 'accent';
  dashed?: boolean;
  active?: boolean;
  attrs?: Attributes;
}
export type Arrangement = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' |
  'row' | 'column' | 'spaceX' | 'spaceY' | 'layers';
export interface GraphHandle {
  frame(ids?: string[]): void;
  focus(): void;
  cancel(): void;
  // Returns a non-overlapping insertion point and freezes existing positions.
  place(w: number, h: number, near?: Point): Point;
}
