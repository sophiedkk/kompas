// Color scheme, high contrast and contrast ratios, for checks (docs/architecture.md section 13.2).

import Gio from 'gi://Gio';
import St from 'gi://St';

import { waitFor } from './helpers.js';

export async function setHighContrast(enabled) {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
    settings.set_boolean('high-contrast', enabled);
    await waitFor(`high contrast to be ${enabled ? 'on' : 'off'}`, () => St.Settings.get().high_contrast === enabled);
}

// The user session mode prefers dark; prefer-light gives the light style (getStyleVariant in
// js/ui/main.js, tag 51.2). The shell reloads its theme only when the style changes between
// light and dark, so only such a change waits for the reload.
export async function setColorScheme(scheme) {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    const old = settings.get_string('color-scheme');
    if (old === scheme) return;
    if ((old === 'prefer-light') === (scheme === 'prefer-light')) {
        settings.set_string('color-scheme', scheme);
        return;
    }
    const context = St.ThemeContext.get_for_stage(global.stage);
    let reloaded = false;
    const id = context.connect('changed', () => {
        reloaded = true;
    });
    try {
        settings.set_string('color-scheme', scheme);
        await waitFor(`the theme to reload for ${scheme}`, () => reloaded);
    } finally {
        context.disconnect(id);
    }
}

// The relative luminance of a colour (WCAG 2.x), from channels of 0 to 255.
function luminance(color) {
    const channel = (value) => {
        const unit = value / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(color.red) + 0.7152 * channel(color.green) + 0.0722 * channel(color.blue);
}

// `color` as it looks on the opaque `background`.
function blend(color, background) {
    const part = color.alpha / 255;
    const mix = (channel) => color[channel] * part + background[channel] * (1 - part);
    return { red: mix('red'), green: mix('green'), blue: mix('blue') };
}

export function contrast(text, background) {
    const shown = blend(text, background);
    const [high, low] = [luminance(shown), luminance(background)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
}

// `color` on the opaque `base`.
export function over(color, base) {
    return { ...blend(color, base), alpha: 255 };
}
