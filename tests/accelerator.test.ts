import { describe, expect, it } from 'vitest';

import { clashLabels, findClashes, normalizeAccelerator } from '../src/lib/accelerator.js';

describe('normalizeAccelerator', () => {
    it('merges modifier aliases', () => {
        expect(normalizeAccelerator('<Mod4>slash')).toBe(normalizeAccelerator('<Super>slash'));
        expect(normalizeAccelerator('<Primary>q')).toBe(normalizeAccelerator('<Control>q'));
        expect(normalizeAccelerator('<Ctrl>q')).toBe(normalizeAccelerator('<Control>q'));
        expect(normalizeAccelerator('<Mod1>Tab')).toBe(normalizeAccelerator('<Alt>Tab'));
    });

    it('compares modifiers as a set', () => {
        expect(normalizeAccelerator('<Shift><Super>s')).toBe(
            normalizeAccelerator('<Super><Shift>s'),
        );
        expect(normalizeAccelerator('<Super><Super>s')).toBe(normalizeAccelerator('<Super>s'));
    });

    it('ignores the case of modifier names', () => {
        expect(normalizeAccelerator('<SUPER>slash')).toBe(normalizeAccelerator('<super>slash'));
    });

    it('lowercases a single-letter key', () => {
        expect(normalizeAccelerator('<Super>A')).toBe(normalizeAccelerator('<Super>a'));
    });

    it('keeps the case of a longer key name', () => {
        expect(normalizeAccelerator('<Super>Page_Up')).not.toBe(
            normalizeAccelerator('<Super>page_up'),
        );
    });

    it('tells different keys and modifiers apart', () => {
        expect(normalizeAccelerator('<Super>slash')).not.toBe(
            normalizeAccelerator('<Super>period'),
        );
        expect(normalizeAccelerator('<Super>slash')).not.toBe(normalizeAccelerator('<Alt>slash'));
        expect(normalizeAccelerator('slash')).not.toBe(normalizeAccelerator('<Super>slash'));
    });

    it('tells a key name with a plus sign apart from a keystroke with modifiers', () => {
        expect(normalizeAccelerator('super+slash')).not.toBe(normalizeAccelerator('<Super>slash'));
    });

    it('reads the modifier names gtk_accelerator_name writes', () => {
        expect(normalizeAccelerator('<Control><Alt>t')).toBe(normalizeAccelerator('<Alt><Ctrl>t'));
        expect(normalizeAccelerator('<Shift><Control><Alt><Meta><Super><Hyper>slash')).toBe(
            '<alt><control><hyper><meta><shift><super>slash',
        );
    });

    it('reads the keycode form gtk_accelerator_name_with_keycode writes without a keyval', () => {
        expect(normalizeAccelerator('<Super>0x3d')).toBe('<super>0x3d');
        expect(normalizeAccelerator('<Super>0x3d')).not.toBe(normalizeAccelerator('<Super>slash'));
    });

    it('trims the text', () => {
        expect(normalizeAccelerator(' <Super>slash ')).toBe(normalizeAccelerator('<Super>slash'));
    });

    it('returns null for text that is not an accelerator', () => {
        expect(normalizeAccelerator('')).toBeNull();
        expect(normalizeAccelerator('<Super>')).toBeNull();
        expect(normalizeAccelerator('<Super slash')).toBeNull();
        expect(normalizeAccelerator('<Nonsense>slash')).toBeNull();
        expect(normalizeAccelerator('two words')).toBeNull();
    });
});

describe('findClashes', () => {
    const shell = {
        source: 'org.gnome.shell.keybindings toggle-overview',
        accelerators: ['<Mod4>slash'],
    };
    const custom = { source: 'custom shortcut custom0', accelerators: ['<Super>slash'] };
    const other = { source: 'org.gnome.desktop.wm.keybindings close', accelerators: ['<Alt>F4'] };

    it('finds every binding that holds the same keystroke', () => {
        expect(findClashes(['<Super>slash'], [shell, other, custom])).toEqual([
            { accelerator: '<Super>slash', source: shell.source },
            { accelerator: '<Super>slash', source: custom.source },
        ]);
    });

    it('checks each of Kompas own accelerators', () => {
        expect(findClashes(['<Super>k', '<Alt>F4'], [shell, other])).toEqual([
            { accelerator: '<Alt>F4', source: other.source },
        ]);
    });

    it('finds nothing without a shared keystroke', () => {
        expect(findClashes(['<Super>k'], [shell, other, custom])).toEqual([]);
    });

    it('skips an own value that is not an accelerator', () => {
        expect(findClashes(['', 'disabled words'], [shell])).toEqual([]);
    });

    it('skips a binding value that is not an accelerator', () => {
        expect(
            findClashes(['<Super>slash'], [{ source: 'x', accelerators: ['', '<Bad>slash'] }]),
        ).toEqual([]);
    });
});

describe('clashLabels', () => {
    const overview = {
        source: 'org.gnome.shell.keybindings toggle-overview',
        accelerators: ['<Super>slash'],
        label: 'Show the overview',
    };
    const close = {
        source: 'org.gnome.desktop.wm.keybindings close',
        accelerators: ['<Alt>F4'],
        label: 'Close window',
    };

    it('returns the label of each clashing binding', () => {
        expect(clashLabels(['<Mod4>slash'], [overview, close])).toEqual(['Show the overview']);
    });

    it('shows the source of a binding without a label', () => {
        const bare = { source: 'extension tiles@example.invalid', accelerators: ['<Super>slash'] };
        expect(clashLabels(['<Super>slash'], [bare])).toEqual([bare.source]);
    });

    it('lists a label once when two bindings share it', () => {
        const again = { ...overview, source: 'org.example.other toggle' };
        expect(clashLabels(['<Super>slash'], [overview, again])).toEqual(['Show the overview']);
    });

    it('returns nothing without a clash', () => {
        expect(clashLabels(['<Super>k'], [overview, close])).toEqual([]);
    });
});
