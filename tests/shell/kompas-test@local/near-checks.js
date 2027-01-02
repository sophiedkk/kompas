// Checks for near matches (docs/architecture.md section 6.7), with the invented app
// "Darkroom Photos" of kompas-dark-app.desktop.

import {
    NEAR_FOUND_ID,
    NEAR_FOUND_TERM,
    NEAR_HELD_TERM,
    SLOW_PROVIDER,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import {
    WEB_ID,
    assert,
    findActor,
    idle,
    isTile,
    listed,
    rowFor,
    selectedRow,
    waitFor,
    withOpenPopup,
} from './helpers.js';
import { COMMANDS, withPower } from './power-checks.js';

const DARKROOM = 'kompas-dark-app.desktop';
const [, , LOG_OUT, RESTART] = COMMANDS;

const label = () => findActor('kompas-no-results');

async function waitNear(target) {
    await waitFor(`${DARKROOM} as a near match; ${listed(target)}`, () => target.resultIds.join() === [DARKROOM, WEB_ID].join());
}

// Section 6.7: a typo finds the app once the search settled, as the selected first tile, and
// the status line says nothing.
async function nearMatchAfterSettling() {
    await withOpenPopup(async (target) => {
        target.setQuery('drakroom');
        assert(!target.resultIds.includes(DARKROOM), `listed before the search settled: ${listed(target)}`);
        await waitNear(target);
        await waitFor('the near match to be selected', () => selectedRow() === 0);
        assert(isTile(rowFor(target, DARKROOM)), 'the near match is not a tile');
        assert(!label().visible, 'No results shows beside a near match');
    });
}

// Section 6.7: a provider that has not answered keeps near matches away, and its empty answer
// brings them.
async function nearMatchWaitsForProvider() {
    await withProviderQuery(NEAR_HELD_TERM, async (target) => {
        await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
        await waitFor('the fast provider to get the query', () => testProviders.fast.calls.length > 0);
        await idle();
        assert(target.resultIds.join() === WEB_ID, `listed while a provider runs: ${listed(target)}`);
        testProviders.slow.release();
        await waitNear(target);
    });
}

// Section 6.7: a late provider result is a find, so no near match shows.
async function nearMatchNotBesideProviderResult() {
    await withProviderQuery(NEAR_FOUND_TERM, async (target) => {
        const id = providerResultId(SLOW_PROVIDER, NEAR_FOUND_ID);
        const none = () => assert(!target.resultIds.includes(DARKROOM), `a near match shows: ${listed(target)}`);
        await waitFor('the slow provider to hold the query', () => {
            none();
            return testProviders.slow.pending.length > 0;
        });
        testProviders.slow.release();
        await waitFor(`${id} in the results`, () => {
            none();
            return target.resultIds.includes(id);
        });
        await idle();
        none();
    });
}

// Section 6.7: a changed query starts anew, so two mistakes list nothing.
async function nearMatchDroppedOnChange() {
    await withOpenPopup(async (target) => {
        target.setQuery('drakroom');
        await waitNear(target);
        target.setQuery('drakrooms');
        assert(!target.resultIds.includes(DARKROOM), `the near match stays: ${listed(target)}`);
        await waitFor('No results', () => label().visible && target.resultIds.join() === WEB_ID);
    });
}

// Section 6.7: a power command is never a near match, while another command is.
async function nearMatchNeverPower() {
    await withPower({}, async () => {
        await withOpenPopup(async (target) => {
            for (const [command, typo] of [[RESTART, 'restrat'], [LOG_OUT, 'lgo out']]) {
                target.setQuery(command.query);
                await waitFor(`${command.id} to be listed`, () => target.resultIds.includes(command.id));
                target.setQuery(typo);
                await waitFor(`the search for ${typo} to settle`, () => label().visible);
                assert(target.resultIds.join() === WEB_ID, `${typo} listed ${listed(target)}`);
            }
            target.setQuery('dakr style');
            await waitFor('Dark Style as a near match', () => target.resultIds.includes('command:dark-style'));
        });
    });
}

export const nearChecks = [
    ['near-match-after-settling', nearMatchAfterSettling],
    ['near-match-waits-for-provider', nearMatchWaitsForProvider],
    ['near-match-not-beside-provider-result', nearMatchNotBesideProviderResult],
    ['near-match-dropped-on-change', nearMatchDroppedOnChange],
    ['near-match-never-power', nearMatchNeverPower],
];
