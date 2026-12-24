import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type { ClipboardKeeper } from '../clipboard-keeper.js';
import type { CommandAction, CommandState } from '../lib/actions.js';
import { splitKeywords } from '../lib/commands.js';
import { CLIPBOARD_HISTORY_KEY } from '../lib/settings.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import { showOsd } from '../osd.js';
import { SignalTracker } from '../signal-tracker.js';
import type { CommandModule } from './command.js';

// The commands of docs/architecture.md section 10.12, listed while the setting is on.

abstract class ClipboardCommand {
    readonly #settings: Gio.Settings;
    readonly #tracker = new SignalTracker();

    constructor(settings: Gio.Settings) {
        this.#settings = settings;
    }

    protected get recording(): boolean {
        return this.#settings.get_boolean(CLIPBOARD_HISTORY_KEY);
    }

    open(changed: () => void): void {
        this.#tracker.connect(this.#settings, `changed::${CLIPBOARD_HISTORY_KEY}`, changed);
    }

    close(): void {
        this.#tracker.disconnectAll();
    }

    destroy(): void {
        this.close();
    }
}

class ClearClipboard extends ClipboardCommand implements CommandModule {
    readonly id = 'clear-clipboard';
    readonly name = _('Clear Clipboard History');
    readonly englishName = 'Clear Clipboard History';
    readonly keywords = [
        ...splitKeywords(_('clipboard;erase;delete;')),
        ...splitKeywords('clipboard;erase;delete;'),
    ];
    readonly icon = new Gio.ThemedIcon({ name: 'edit-clear-all-symbolic' });
    readonly texts = null;
    readonly ownAction = 'clear-clips';
    readonly #keeper: Pick<ClipboardKeeper, 'clear'>;

    constructor(settings: Gio.Settings, keeper: Pick<ClipboardKeeper, 'clear'>) {
        super(settings);
        this.#keeper = keeper;
    }

    note(): string {
        return _('Removes every item');
    }

    state(): 'none' | null {
        return this.recording ? 'none' : null;
    }

    run(action: CommandAction): void {
        if (action !== 'clear-clips') return;
        this.#keeper.clear();
        showOsd(this.icon, _('Clipboard history cleared'));
    }
}

class PauseClipboard extends ClipboardCommand implements CommandModule {
    readonly id = 'pause-clipboard';
    readonly name = _('Pause Clipboard History');
    readonly englishName = 'Pause Clipboard History';
    readonly keywords = [
        ...splitKeywords(_('clipboard;resume;record;')),
        ...splitKeywords('clipboard;resume;record;'),
    ];
    readonly icon = new Gio.ThemedIcon({ name: 'media-playback-pause-symbolic' });
    readonly texts: SwitchTexts = {
        turnedOn: _('Clipboard history paused'),
        turnedOff: _('Clipboard history resumed'),
        couldNotTurnOn: _('Could not pause Clipboard History'),
        couldNotTurnOff: _('Could not resume Clipboard History'),
    };
    readonly #history: ClipboardKeeper['history'];

    constructor(settings: Gio.Settings, history: ClipboardKeeper['history']) {
        super(settings);
        this.#history = history;
    }

    state(): CommandState | null {
        if (!this.recording) return null;
        return this.#history.paused ? 'on' : 'off';
    }

    run(action: CommandAction): void {
        if (action !== 'turn-on' && action !== 'turn-off') return;
        this.#history.paused = action === 'turn-on';
    }
}

class OpenHistory extends ClipboardCommand implements CommandModule {
    readonly id = 'clipboard-history';
    readonly name = _('Clipboard History');
    readonly englishName = 'Clipboard History';
    readonly keywords = [
        ...splitKeywords(_('clipboard;paste;copied;')),
        ...splitKeywords('clipboard;paste;copied;'),
    ];
    readonly icon = new Gio.ThemedIcon({ name: 'edit-paste-symbolic' });
    readonly texts = null;
    readonly ownAction = 'show-history';
    readonly #show: () => void;

    constructor(settings: Gio.Settings, show: () => void) {
        super(settings);
        this.#show = show;
    }

    note(): string {
        return _('Search what you copied');
    }

    state(): 'none' | null {
        return this.recording ? 'none' : null;
    }

    // NOTE: docs/architecture.md section 10.12: the open popup runs `show-history` itself, so
    // this runs for a hotkey, which opens the popup in the view.
    run(action: CommandAction): void {
        if (action === 'show-history') this.#show();
    }
}

/**
 * Clipboard History, Clear Clipboard History and Pause Clipboard History. `show` opens the
 * popup in the clipboard view.
 */
export function clipboardCommands(
    settings: Gio.Settings,
    keeper: ClipboardKeeper,
    show: () => void,
): CommandModule[] {
    return [
        new OpenHistory(settings, show),
        new ClearClipboard(settings, keeper),
        new PauseClipboard(settings, keeper.history),
    ];
}
