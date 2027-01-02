// Checks for what a screen reader is told (docs/architecture.md section 5.2). Every name and text
// here is invented.

import Atk from 'gi://Atk';

import {
    assert,
    findActor,
    searchFor,
    WEB_ID,
    waitFor,
    withAnnouncements,
    withOpenPopup,
} from './helpers.js';

// Section 5.2: the popup is a panel named Kompas, and no dialog, in which Orca would read every
// label that changes.
async function popupNamed() {
    await withOpenPopup(async () => {
        const accessible = findActor('kompas-box').get_accessible();
        assert(accessible.get_name() === 'Kompas', `the popup is named ${accessible.get_name()}`);
        assert(accessible.get_role() === Atk.Role.PANEL, `the popup has the role ${accessible.get_role()}`);
    });
}

// Section 5.2: the line below the entry is read out, politely, when it appears, and not again
// for the keys after it, while the providers of each new query are searched.
async function statusAnnounced() {
    await withOpenPopup(async (target) => {
        await withAnnouncements(async (said) => {
            const texts = () => said.map(({ text }) => text).join('|');
            const settled = async (query) => {
                await searchFor(target, query, WEB_ID);
                await waitFor(`the providers to answer ${query}`, () => !target.searching);
            };
            await settled('zzqxv');
            assert(texts() === 'No results', `said ${texts()}`);
            assert(said[0].politeness === Atk.Live.POLITE, `said with ${said[0].politeness}`);
            for (const query of ['zzqxvw', 'zzqxvwy', 'zzqxv']) await settled(query);
            assert(texts() === 'No results', `said ${texts()}`);
            await settled('Kompas');
            await settled('zzqxv');
            assert(texts() === 'No results|No results', `said ${texts()}`);
        });
    });
}

export const a11yChecks = [
    ['popup-named', popupNamed],
    ['status-announced', statusAnnounced],
];
