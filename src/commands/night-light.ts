import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { splitKeywords } from '../lib/commands.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import { SettingSwitch } from './setting-switch.js';

// NOTE: NightLightToggle in js/ui/status/nightLight.js (tag 51.2) shows 'Night Light' with
// 'night-light-symbolic', writes `night-light-enabled` and is visible while the monitor
// manager's `night-light-supported` is true.
const SCHEMA = 'org.gnome.settings-daemon.plugins.color';
const TARGET = { key: 'night-light-enabled', onWhen: true };

const ENGLISH_NAME = 'Night Light';
const ICON_NAME = 'night-light-symbolic';
const ENGLISH_KEYWORDS = 'blue light;warm colors;color temperature;eyes;';

/** Night Light: warmer screen colours (docs/architecture.md section 10.17). */
export class NightLight extends SettingSwitch {
    readonly id = 'night-light';
    readonly name = _('Night Light');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('blue light;warm colors;color temperature;eyes;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts: SwitchTexts = {
        turnedOn: _('Night Light on'),
        turnedOff: _('Night Light off'),
        couldNotTurnOn: _('Could not turn on Night Light'),
        couldNotTurnOff: _('Could not turn off Night Light'),
    };

    constructor() {
        super(SCHEMA, TARGET);
    }

    // NOTE: update_night_light_supported in src/backends/meta-monitor-manager.c (Mutter 51.2)
    // sets the property from the CRTCs' gamma tables and colour matrices, and notifies it.
    protected override supported(): boolean {
        return global.backend.get_monitor_manager().night_light_supported;
    }

    override open(changed: () => void): void {
        super.open(changed);
        this.tracker.connect(
            global.backend.get_monitor_manager(),
            'notify::night-light-supported',
            changed,
        );
    }
}
