import type { Component, GroupBoundaryLayout } from './types';
import { fitContainerBoundary, isExternalOutsideBoundary } from './container-layout';

export class ChatLayoutError extends Error {
  constructor() { super('LAYOUT_CONSTRAINT: Positions cannot fit without moving protected elements. Supply valid positions or request rearrangement.'); }
}
const overlaps = (a: Component, b: Component) => a.position.x < b.position.x + b.size.width + 24 && b.position.x < a.position.x + a.size.width + 24 && a.position.y < b.position.y + b.size.height + 24 && b.position.y < a.position.y + a.size.height + 24;

/** Only IDs in automatic may move; explicit and saved coordinates are protected. */
export function placeChatComponents(input: Component[], automatic: Set<string>, scoped: boolean): { components: Component[]; boundary: GroupBoundaryLayout | null } {
  const components = structuredClone(input);
  for (const c of components) if (![c.position.x, c.position.y, c.size.width, c.size.height, c.position.x + c.size.width, c.position.y + c.size.height].every(Number.isFinite) || c.size.width <= 0 || c.size.height <= 0) throw new ChatLayoutError();
  const placed = components.filter(c => !automatic.has(c.id));
  const place = (component: Component, x: number, y: number) => {
    component.position = { x, y };
    for (let attempt = 0; attempt <= components.length; attempt++) {
      const collisions = placed.filter(other => overlaps(component, other));
      if (!collisions.length) { placed.push(component); return; }
      component.position.x = Math.max(...collisions.map(c => c.position.x + c.size.width + 24));
      if (!Number.isFinite(component.position.x + component.size.width)) break;
    }
    throw new ChatLayoutError();
  };
  for (const c of components) if (automatic.has(c.id) && (!scoped || c.role !== 'external')) place(c, scoped ? 24 : 0, scoped ? 68 : 0);
  const boundary = scoped ? fitContainerBoundary(components.filter(c => c.role !== 'external')) : null;
  if (boundary) for (const c of components) if (automatic.has(c.id) && c.role === 'external') place(c, boundary.position.x + boundary.size.width + 24, boundary.position.y);
  for (let i = 0; i < components.length; i++) {
    const c = components[i];
    if (components.slice(i + 1).some(other => overlaps(c, other)) || (boundary && c.role === 'external' && !isExternalOutsideBoundary(boundary, c.position, c.size))) throw new ChatLayoutError();
  }
  return { components, boundary };
}
