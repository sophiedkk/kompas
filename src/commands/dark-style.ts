import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type { CommandAction, CommandState } from '../lib/actions.js';
import { COLOR_SCHEME_KEY, stateOfColorScheme, writeColorScheme } from '../lib/color-scheme.js';
import { splitKeywords } from '../lib/commands.js';
import { warn } from '../lib/log.js';
import { SignalTracker } from '../signal-tracker.js';
import type { CommandModule } from './command.js';
import { releaseSettings } from '../release-settings.js';

const SCHEMA = 'org.gnome.desktop.interface';

// NOTE: DarkModeToggle in js/ui/status/darkMode.js (tag 51.2) shows the title 'Dark Style' with the
// icon 'dark-mode-symbolic' (gnome-shell-icons.gresource), reads `color-scheme` on
// `changed::color-scheme` and is on when it is 'prefer-dark' (docs/architecture.md section 10.2).
const ENGLISH_NAME = 'Dark Style';
const ICON_NAME = 'dark-mode-symbolic';
// NOTE: section 10.1: keywords are one string with semicolons, as in a desktop file.
const ENGLISH_KEYWORDS = 'dark mode;night;theme;appearance;color scheme;light mode;';

/** Dark style: the `color-scheme` key of `org.gnome.desktop.interface`. */
export class DarkStyle implements CommandModule {
    readonly id = 'dark-style';
    readonly name = _('Dark Style');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('dark mode;night;theme;appearance;color scheme;light mode;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts = null;
    readonly #settings = new Gio.Settings({ schema_id: SCHEMA });
    readonly #tracker = new SignalTracker();

    state(): CommandState {
        return stateOfColorScheme(this.#settings.get_string(COLOR_SCHEME_KEY));
    }

    open(changed: () => void): void {
        this.#tracker.connect(this.#settings, `changed::${COLOR_SCHEME_KEY}`, changed);
    }

    close(): void {
        this.#tracker.disconnectAll();
    }

    run(action: CommandAction): void {
        // A command with a state offers no other action, and nothing blocks a setting.
        if (action !== 'turn-on' && action !== 'turn-off') return;
        const written = writeColorScheme(
            {
                isWritable: (key) => this.#settings.is_writable(key),
                setString: (key, value) => this.#settings.set_string(key, value),
            },
            action,
        );
        if (!written) warn(`dark style: ${COLOR_SCHEME_KEY} was not written`);
    }

    destroy(): void {
        this.#tracker.disconnectAll();
        releaseSettings(this.#settings);
    }
}
