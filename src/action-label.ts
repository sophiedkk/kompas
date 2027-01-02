import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { type ActionId, isOwnAppAction, type OwnAppAction } from './lib/actions.js';
import type { ResultItem } from './result.js';

/** The actions whose label comes from the result or from the popup's state. */
type VaryingAction =
    | 'show-block'
    | 'open-calculator'
    | 'run-power'
    | 'clear-clips'
    | 'show-history'
    | 'copy-typed'
    | 'launch-search'
    | 'toggle-preview';

// Functions, because gettext knows the extension's translations only once it is enabled.
const LABELS: Readonly<Record<Exclude<ActionId, OwnAppAction | VaryingAction>, () => string>> = {
    open: () => _('Open'),
    'search-web': () => _('Open'),
    'search-link': () => _('Open'),
    'open-typed': () => _('Open'),
    'new-window': () => _('New Window'),
    quit: () => _('Quit'),
    switch: () => _('Switch'),
    close: () => _('Close'),
    'show-in-files': () => _('Show in Files'),
    'show-typed': () => _('Show in Files'),
    'copy-path': () => _('Copy Path'),
    paste: () => _('Paste'),
    'paste-answer': () => _('Paste'),
    'paste-clip': () => _('Paste'),
    copy: () => _('Copy'),
    'copy-answer': () => _('Copy'),
    'copy-clip': () => _('Copy'),
    'save-snippet': () => _('Save as Snippet'),
    'remove-clip': () => _('Remove'),
    'turn-on': () => _('Turn On'),
    'turn-off': () => _('Turn Off'),
    'run-script': () => _('Run'),
    'ask-script-text': () => _('Run'),
    'approve-script': () => _('Approve…'),
    'set-alias': () => _('Set Alias…'),
    'set-hotkey': () => _('Set Hotkey…'),
    'forget-picks': () => _('Forget Picks'),
};

// A path's actions also show it in Files; an address has no such action.
function copyTypedLabel(item: ResultItem): string {
    return item.actions.some((other) => other === 'show-typed') ? _('Copy Path') : _('Copy');
}

function varyingLabel(action: VaryingAction, item: ResultItem, previewShown: boolean): string {
    switch (action) {
        // A blocked command's second line shows this one too (section 10.1).
        case 'show-block':
            return item.blockLabel ?? '';
        case 'open-calculator':
            return item.calculatorLabel ?? '';
        // The action of such a command has its name (section 10).
        case 'run-power':
        case 'clear-clips':
        case 'show-history':
            return item.name;
        case 'copy-typed':
            return copyTypedLabel(item);
        case 'launch-search':
            // A function, so a `$` in the app's name is not read as a replacement pattern.
            return _('Search in %s').replace('%s', () => item.appName ?? '');
        case 'toggle-preview':
            return previewShown ? _('Hide Preview') : _('Show Preview');
    }
}

function isVarying(action: Exclude<ActionId, OwnAppAction>): action is VaryingAction {
    return !(action in LABELS);
}

/** The label of an action in the action list (docs/architecture.md section 7.1). */
export function actionLabel(action: ActionId, item: ResultItem, previewShown: boolean): string {
    // The desktop file words it (section 7.5).
    if (isOwnAppAction(action)) return item.actionNames?.get(action) ?? '';
    if (isVarying(action)) return varyingLabel(action, item, previewShown);
    return LABELS[action]();
}
