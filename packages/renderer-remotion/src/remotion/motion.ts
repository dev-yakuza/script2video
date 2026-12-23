/**
 * Entrance styles from motion plans (motion plan 3.1, 3.4, 4.4). Components get their visual's
 * plan from MotionContext (Root sets it per segment) and the frame from Remotion; every timing
 * comes from the plan, so the stills see the same numbers.
 */
import { createContext, useContext } from 'react';
import type React from 'react';
import {
  compose as composeStyle,
  cubicOut,
  itemEnter as itemEnterStyle,
  progress,
  type Animation,
  type ItemPlan,
  type Style,
  type VisualPlan,
} from '../motion-timing';

export { enterStyle, fadeColor, pulseScale } from '../motion-timing';

/** motion-timing `compose`, typed for React styles. */
export function compose(
  base: React.CSSProperties,
  enter: React.CSSProperties,
  pulse = 1,
): React.CSSProperties {
  return composeStyle(base as Style, enter as Style, pulse) as React.CSSProperties;
}

/** motion-timing `itemEnter`, typed for React styles. */
export function itemEnter(item: ItemPlan | undefined, frame: number): React.CSSProperties {
  return itemEnterStyle(item, frame) as React.CSSProperties;
}

export interface Motion {
  /** The visual's plan; null only outside Root's segments (none today): drawn as 0.13.2. */
  plan: VisualPlan | null;
  animation: Animation;
}
export const MotionContext = createContext<Motion>({ plan: null, animation: 'off' });
export const useMotion = () => useContext(MotionContext);

/** Whether entrances are drawn from the plan (else the 0.13.2 look, kept for `off`). */
export const isFull = (m: Motion): boolean => m.plan !== null && m.animation === 'full';

/** Item i of the plan in context (any animation: off still hides items not yet revealed). */
export function planItem(m: Motion, i: number, frame: number): React.CSSProperties {
  return m.plan ? itemEnter(m.plan.items[i], frame) : {};
}

/** 0..1 eased progress of the panel (table grid, markdown panel); 1 without a plan. */
export function panelProgress(m: Motion, frame: number): number {
  if (!isFull(m)) return 1;
  const { start, len } = m.plan!.panel;
  return cubicOut(progress(frame, start, len));
}
