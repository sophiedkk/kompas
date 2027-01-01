// Checks for the bold match in a row's name (docs/architecture.md section 5.2).

import { FAST_PROVIDER, MARKUP_ID, MARKUP_NAME, MARKUP_TERM, providerResultId, withProviderQuery } from './fake-providers.js';
import { APP_ID, assert, childNamed, rowFor, searchFor, withOpenPopup } from './helpers.js';

// The weight attributes of the label's Pango layout, one "<start byte> <end byte> weight <value>"
// line each (pango_attr_list_to_string). GJS cannot read an attribute's AttrClass, so the
// check reads the serialized list.
function weightAttributes(label) {
    const serialized = label.clutter_text.get_layout().get_attributes()?.to_string() ?? '';
    return serialized.split('\n').filter((line) => line.includes(' weight '));
}

function assertBoldName(target, id, name, expected) {
    const label = childNamed(rowFor(target, id), 'kompas-row-name');
    assert(label, `no kompas-row-name actor for ${id}`);
    assert(label.clutter_text.get_use_markup(), `the name of ${id} is not markup`);
    assert(label.text === name, `the name of ${id} reads ${JSON.stringify(label.text)}`);
    const bold = weightAttributes(label).join(', ');
    assert(bold === expected, `the weight attributes of ${id} are [${bold}], not [${expected}]`);
}

// Section 5.2: "test" bolds the word Test of "Kompas Test App".
async function appNameBold() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'test', APP_ID);
        assertBoldName(target, APP_ID, 'Kompas Test App', '7 11 weight bold');
    });
}

// Section 6.1: two words of the name in the wrong order find the app and bold both.
async function wordSearchBold() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'app test', APP_ID);
        const tile = rowFor(target, APP_ID);
        assert(childNamed(tile, 'kompas-row-icon'), `no icon on the tile of ${APP_ID}`);
        assertBoldName(target, APP_ID, 'Kompas Test App', '7 11 weight bold, 12 15 weight bold');
    });
}

// Section 5.2: a provider result's name holds < and &, which show as written around the bold match.
async function providerNameEscaped() {
    await withProviderQuery(MARKUP_TERM, async (target) => {
        const id = providerResultId(FAST_PROVIDER, MARKUP_ID);
        await searchFor(target, MARKUP_TERM, id);
        assertBoldName(target, id, MARKUP_NAME, '15 27 weight bold');
    });
}

export const highlightChecks = [
    ['app-name-bold', appNameBold],
    ['word-search-bold', wordSearchBold],
    ['provider-name-escaped', providerNameEscaped],
];
