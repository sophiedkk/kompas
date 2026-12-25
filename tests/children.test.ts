import { describe, expect, it } from 'vitest';

import { type ChildPlan, planChildren } from '../src/lib/children.js';

const [a, b, c, d] = [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }];
type Child = typeof a;

// What a container holds after the plan ran, as Clutter runs it.
function run(current: readonly Child[], plan: ChildPlan<Child>): Child[] {
    const box = current.filter((child) => !plan.removed.includes(child));
    for (const { child, index, added } of plan.placed) {
        if (!added) box.splice(box.indexOf(child), 1);
        box.splice(index, 0, child);
    }
    return box;
}

function touched(plan: ChildPlan<Child>): string[] {
    return plan.placed.map(({ child }) => child.name);
}

describe('planChildren', () => {
    it('does nothing when nothing changed', () => {
        expect(planChildren([a, b], [a, b])).toEqual({ removed: [], placed: [] });
    });

    it('adds a child above the others without touching them', () => {
        const plan = planChildren([b, c], [a, b, c]);
        expect(plan).toEqual({ removed: [], placed: [{ child: a, index: 0, added: true }] });
    });

    it('adds a child below the others without touching them', () => {
        expect(touched(planChildren([a], [a, b]))).toEqual(['b']);
    });

    it('adds a child between the others without touching them', () => {
        expect(touched(planChildren([a, c], [a, b, c]))).toEqual(['b']);
    });

    it('removes the children that are gone and keeps the rest in place', () => {
        const plan = planChildren([a, b, c], [a, c]);
        expect(plan).toEqual({ removed: [b], placed: [] });
    });

    it('takes a child in place of another at the same spot', () => {
        const plan = planChildren([a, b, c], [a, d, c]);
        expect([plan.removed, touched(plan)]).toEqual([[b], ['d']]);
    });

    it('moves a child that changed places', () => {
        const plan = planChildren([a, b], [b, a]);
        expect(plan.placed).toEqual([{ child: b, index: 0, added: false }]);
    });

    it('compares children by identity', () => {
        expect(planChildren([a], [{ name: 'a' }]).removed).toEqual([a]);
    });

    it.each([
        [[], []],
        [[], [a, b]],
        [[a, b], []],
        [
            [a, b, c],
            [c, b, a],
        ],
        [
            [a, b, c],
            [d, c, a],
        ],
    ])('turns %j into %j', (current, wanted) => {
        expect(run(current, planChildren(current, wanted))).toEqual(wanted);
    });
});
