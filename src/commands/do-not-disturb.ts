import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { splitKeywords } from '../lib/commands.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import { SettingSwitch } from './setting-switch.js';

// NOTE: DoNotDisturbToggle in js/ui/status/doNotDisturb.js (tag 51.2) shows 'Do Not Disturb' with
// 'notifications-disabled-symbolic' and is checked while `show-banners` is false.
const SCHEMA = 'org.gnome.desktop.notifications';
const TARGET = { key: 'show-banners', onWhen: false };

const ENGLISH_NAME = 'Do Not Disturb';
const ICON_NAME = 'notifications-disabled-symbolic';
const ENGLISH_KEYWORDS = 'notifications;banners;silence;mute;focus;dnd;';

/** Do Not Disturb: no notification banners (docs/architecture.md section 10.17). */
export class DoNotDisturb extends SettingSwitch {
    readonly id = 'do-not-disturb';
    readonly name = _('Do Not Disturb');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('notifications;banners;silence;mute;focus;dnd;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts: SwitchTexts = {
        turnedOn: _('Do Not Disturb on'),
        turnedOff: _('Do Not Disturb off'),
        couldNotTurnOn: _('Could not turn on Do Not Disturb'),
        couldNotTurnOff: _('Could not turn off Do Not Disturb'),
    };

    constructor() {
        super(SCHEMA, TARGET);
    }
}
