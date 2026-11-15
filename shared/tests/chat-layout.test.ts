import { describe, expect, it } from 'vitest';
import { placeChatComponents } from '../src/domain/chat-layout';
import { DEFAULT_COMPONENT_SIZE, type Component } from '../src/domain/types';
import { calculateGroupBounds, isMemberWithinGroup } from '../src/domain/group-layout';

const box = (id: string, x = 0): Component => ({ id, diagramId: 'diagram', name: id, type: 'software-system', description: null, position: { x, y: 0 }, size: { ...DEFAULT_COMPONENT_SIZE }, createdAt: '', updatedAt: '' });
describe('chat placement', () => {
  it('fits a Context group around complete variable-sized member bodies', () => {
    const result = placeChatComponents([box('a'), { ...box('b'), size: { width: 400, height: 240 } }], new Set(['a', 'b']), false);
    const bounds = calculateGroupBounds(result.components);
    expect(result.components.every(c => isMemberWithinGroup(bounds, c.position, c.size))).toBe(true);
    expect(result.components[1].position.x).toBe(result.components[0].size.width + 24);
  });
  it('places omitted coordinates deterministically with actual sizes and a 24 unit gap', () => {
    const saved = { ...box('saved'), size: { width: 320, height: 160 } };
    const input = [saved, box('second'), box('third')];
    const result = placeChatComponents(input, new Set(['second', 'third']), false);
    expect(result).toEqual(placeChatComponents(input, new Set(['second', 'third']), false));
    expect(result.components[0]).toEqual(saved);
    expect(result.components[1].position.x).toBe(344);
    expect(result.components[2].position.x).toBe(548);
  });
  it('rejects explicit overlap and invalid geometry', () => {
    expect(() => placeChatComponents([box('a'), box('b')], new Set(), false)).toThrow('LAYOUT_CONSTRAINT');
    expect(() => placeChatComponents([{ ...box('a'), size: { width: Infinity, height: 1 } }], new Set(), false)).toThrow('LAYOUT_CONSTRAINT');
  });
  it('encloses internal elements and leaves supporting clearance without moving saved bodies', () => {
    const internal = { ...box('internal', 24), role: 'container' as const, position: { x: 24, y: 68 } };
    const external = { ...box('external'), role: 'external' as const };
    const result = placeChatComponents([internal, external], new Set(['external']), true);
    expect(result.components[0]).toEqual(internal);
    expect(result.components[1].position.x).toBeGreaterThanOrEqual(result.boundary!.position.x + result.boundary!.size.width + 24);
    expect(() => placeChatComponents([internal, external], new Set(), true)).toThrow('LAYOUT_CONSTRAINT');
  });
});
