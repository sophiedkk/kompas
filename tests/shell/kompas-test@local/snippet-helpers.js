// Saved snippets, for checks (docs/architecture.md section 13.2).

import GLib from 'gi://GLib';

import { settings, withSetting } from './helpers.js';

export function snippetId(id) {
    return `snippet:${id}`;
}

export function withSnippets(entries, body) {
    return withSetting(settings(), 'snippets', new GLib.Variant('a(sss)', entries), body);
}
