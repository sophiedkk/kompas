// Checks for the order of apps by use (docs/architecture.md section 6.6). The harness writes the
// invented apps and their use.

import {
    assert,
    rowFor,
    searchFor,
    withOpenPopup,
} from './helpers.js';

const [AMBER, BIRCH, CEDAR] = ['amber', 'birch', 'cedar'].map((name) => `quillfern-${name}.desktop`);

function quillferns(target) {
    return target.resultIds.filter((id) => id.startsWith('quillfern-'));
}

async function listsOrder(wanted) {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'quillfern', wanted[0]);
        assert(quillferns(target).join() === wanted.join(), `the order is ${quillferns(target).join()}`);
    });
}

// Section 6.6, and section 8.1: apps of one rank stand by use, and a pick goes above that.
async function appsByUse() {
    await listsOrder([CEDAR, BIRCH, AMBER]);
    await withOpenPopup(async (target) => {
        await searchFor(target, 'quillfern', AMBER);
        rowFor(target, AMBER).emit('clicked', 1);
        assert(!target.isOpen, 'the popup is still open after the pick');
    });
    await listsOrder([AMBER, CEDAR, BIRCH]);
}

export const useChecks = [['apps-by-use', appsByUse]];
