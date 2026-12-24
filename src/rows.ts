import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { type ActionId, hasOtherActions } from './lib/actions.js';
import { splitRanges, type TextRange } from './lib/match.js';
import type { ProviderGroup, ResultItem, ResultKind, RowBadge } from './result.js';

// NOTE: focus-windows-symbolic ships in adwaita-icon-theme 51.0, the theme the shell falls back
// to. Apps and provider results show none, as in the overview (docs/architecture.md section 5.2).
function kindIconName(kind: ResultKind): string | null {
    switch (kind) {
        case 'window':
            return 'focus-windows-symbolic';
        case 'app':
        case 'provider':
        case 'command':
        case 'web':
        case 'link':
        case 'snippet':
        case 'answer':
        case 'clip':
            return null;
    }
}

// 70% of full opacity; no specification governs this: our own design.
const DESCRIPTION_OPACITY = 178;
const FULL_OPACITY = 255;
const DESCRIPTION_NAME = 'kompas-row-description';

// NOTE: StSettings:high-contrast follows org.gnome.desktop.a11y.interface high-contrast
// (st-settings.c, tag 51.2). In high contrast the shell shows descriptions in the full
// foreground colour (.list-search-result-description in _search-results.scss, tag 51.2).
export function descriptionOpacity(): number {
    return St.Settings.get().high_contrast ? FULL_OPACITY : DESCRIPTION_OPACITY;
}

export function descriptionLabels(actor: Clutter.Actor): Clutter.Actor[] {
    const own = actor.name === DESCRIPTION_NAME ? [actor] : [];
    return [...own, ...actor.get_children().flatMap(descriptionLabels)];
}

// NOTE: Highlighter.highlight in js/misc/util.js (tag 51.2) escapes each piece with
// GLib.markup_escape_text and wraps a match in <b>, so a name with < or & shows as written.
function nameMarkup(name: string, highlights: readonly TextRange[]): string {
    return splitRanges(name, highlights)
        .map((piece) => {
            const escaped = GLib.markup_escape_text(piece.text, -1);
            return piece.matched ? `<b>${escaped}</b>` : escaped;
        })
        .join('');
}

// NOTE: clutter_text_set_markup (clutter-text.c, Mutter 51.2) stores the parsed text, so the
// label's text stays the plain name; a row without a match keeps plain text.
function nameLabel(item: ResultItem): St.Label {
    const label = new St.Label({
        text: item.name,
        name: 'kompas-row-name',
        // The answer is the large line of its row (docs/architecture.md section 10.6).
        style_class:
            item.kind === 'answer' ? 'kompas-row-name kompas-row-answer' : 'kompas-row-name',
    });
    if (item.highlights.length > 0)
        label.clutter_text.set_markup(nameMarkup(item.name, item.highlights));
    return label;
}

function descriptionLabel(description: string | null): St.Label | null {
    if (description === null || description === '') return null;
    return new St.Label({
        text: description,
        name: DESCRIPTION_NAME,
        style_class: 'kompas-row-description',
        // NOTE: St CSS has no opacity property (st-theme-node.c, tag 51.2), and a
        // fixed colour would ignore the theme, so the line is dimmed here.
        opacity: descriptionOpacity(),
    });
}

// NOTE: docs/architecture.md section 5.2: ProviderInfo in js/ui/search.js (tag 51.2) shows a
// provider's app icon and appInfo.get_name(), with that name as its accessible name. ATK_ROLE_HEADING
// is "a heading for content which follows it" (atk/atkobject.h, at-spi2-core 2.62.2).
export function makeHeader(group: ProviderGroup): St.BoxLayout {
    const header = new St.BoxLayout({
        name: 'kompas-group-header',
        style_class: 'kompas-group-header',
        accessible_role: Atk.Role.HEADING,
        accessible_name: group.name,
        x_expand: true,
    });
    header.add_child(
        new St.Icon({
            name: 'kompas-group-icon',
            style_class: 'kompas-group-icon',
            gicon: group.gicon,
            visible: group.gicon !== null,
            y_align: Clutter.ActorAlign.CENTER,
        }),
    );
    header.add_child(
        new St.Label({
            name: 'kompas-group-name',
            style_class: 'kompas-group-name',
            text: group.name,
            y_align: Clutter.ActorAlign.CENTER,
        }),
    );
    return header;
}

// NOTE: docs/architecture.md section 8.1: the overview's status text sits outside its result
// list (SearchResultsView in js/ui/search.js, tag 51.2); this one is no row, so the keys skip
// it. StLabel's accessible takes its text as its name (st-label.c, same tag).
export function noResultsLabel(): St.Label {
    return new St.Label({
        text: _('No results'),
        name: 'kompas-no-results',
        style_class: 'kompas-no-results',
        x_align: Clutter.ActorAlign.CENTER,
        opacity: DESCRIPTION_OPACITY,
        visible: false,
    });
}

// NOTE: docs/architecture.md section 10.1: the badge is a label at the end of the row. It sets
// no ellipsis, so its minimum width is its text and the second line shrinks instead (an
// St.Label ellipsizes by default, st-label.c, tag 51.2). A box lays out right to left in a
// right-to-left list, so the end of the row follows the text direction. Its colours are the
// shell's own `.button` and `.button.default` (gnome-shell-dark.css, tag 51.2).
function badgeLabel(badge: RowBadge | null): St.Label | null {
    if (badge === null) return null;
    const label = new St.Label({
        text: badge.text,
        name: 'kompas-row-badge',
        style_class: badge.active ? 'kompas-row-badge button default' : 'kompas-row-badge button',
        y_align: Clutter.ActorAlign.CENTER,
    });
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    // NOTE: st_widget_update_insensitive (st-widget.c, tag 51.2) marks every actor that is not
    // reactive, and the shell fades the text of `.button:insensitive`; a badge is not disabled.
    label.remove_style_pseudo_class('insensitive');
    return label;
}

/** A row's content and the labels a screen reader names the row by. */
interface RowContent {
    readonly content: St.BoxLayout;
    readonly kind: St.Icon;
    readonly name: St.Label;
    /** The second line and the badge, which a screen reader reads as the row's description. */
    readonly described: readonly St.Label[];
}

// NOTE: ListSearchResult in js/ui/search.js (tag 51.2) names a row by its title label and
// links its second line with DESCRIBED_BY, so a screen reader reads both.
function labelRow(row: St.Widget, name: St.Label, described: readonly St.Label[]): void {
    row.label_actor = name;
    describeRow(row, described);
}

// A row named by something else, such as the action list's back button, keeps its text as
// its description, so a screen reader still reads what the row shows.
function describeRow(row: St.Widget, labels: readonly St.Label[]): void {
    for (const label of labels) {
        row.get_accessible().add_relationship(
            Atk.RelationType.DESCRIBED_BY,
            label.get_accessible(),
        );
    }
}

/**
 * The label of an action in the action list. A blocked command's label, which its second line
 * shows too, and the answer row's "Open in Calculator" come from the result, and the action of a
 * power command, Clear Clipboard History or Clipboard History has its name
 * (docs/architecture.md section 10).
 */
// eslint-disable-next-line complexity -- one case per action, each with its own label
function actionLabel(action: ActionId, item: ResultItem, previewShown: boolean): string {
    switch (action) {
        case 'show-block':
            return item.blockLabel ?? '';
        case 'open-calculator':
            return item.calculatorLabel ?? '';
        case 'run-power':
        case 'clear-clips':
        case 'show-history':
            return item.name;
        case 'open':
        case 'search-web':
        case 'search-link':
            return _('Open');
        case 'new-window':
            return _('New Window');
        case 'quit':
            return _('Quit');
        case 'switch':
            return _('Switch');
        case 'close':
            return _('Close');
        case 'show-in-files':
            return _('Show in Files');
        case 'copy-path':
            return _('Copy Path');
        case 'paste':
        case 'paste-answer':
        case 'paste-clip':
            return _('Paste');
        case 'copy':
        case 'copy-answer':
        case 'copy-clip':
            return _('Copy');
        case 'save-snippet':
            return _('Save as Snippet');
        case 'remove-clip':
            return _('Remove');
        case 'turn-on':
            return _('Turn On');
        case 'turn-off':
            return _('Turn Off');
        case 'set-alias':
            return _('Set Alias…');
        case 'set-hotkey':
            return _('Set Hotkey…');
        case 'toggle-preview':
            return previewShown ? _('Hide Preview') : _('Show Preview');
    }
}

// A copied image's icon sits in a bin of the icon's size, where its thumbnail replaces it
// (docs/architecture.md section 10.12).
function rowIcon(item: ResultItem): St.Widget {
    const icon = new St.Icon({
        gicon: item.gicon,
        fallback_icon_name: 'application-x-executable',
        style_class: 'kompas-row-icon',
        y_align: Clutter.ActorAlign.CENTER,
    });
    if (item.picture === undefined) {
        icon.name = 'kompas-row-icon';
        return icon;
    }
    return new St.Bin({
        name: 'kompas-row-icon',
        style_class: 'kompas-row-thumbnail',
        y_align: Clutter.ActorAlign.CENTER,
        child: icon,
    });
}

function rowContent(item: ResultItem): RowContent {
    const content = new St.BoxLayout({
        name: 'kompas-row-content',
        style_class: 'kompas-row-content',
        x_expand: true,
    });
    // NOTE: an StIcon without an icon has no child (st_icon_update, st-icon.c, tag 51.2), and
    // the stylesheet's `width` fixes the column, so every row's icon and text line up.
    const kind = new St.Icon({
        name: 'kompas-row-kind',
        style_class: 'kompas-row-kind',
        y_align: Clutter.ActorAlign.CENTER,
    });
    const kindIcon = kindIconName(item.kind);
    if (kindIcon !== null) kind.icon_name = kindIcon;
    content.add_child(kind);
    content.add_child(rowIcon(item));
    const text = new St.BoxLayout({
        name: 'kompas-row-text',
        style_class: 'kompas-row-text',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    // NOTE: an St.Label ellipsizes at the end and does not wrap (st-label.c, tag 51.2),
    // so each line stays one line.
    const name = nameLabel(item);
    text.add_child(name);
    const description = descriptionLabel(item.description);
    if (description !== null) text.add_child(description);
    // NOTE: docs/architecture.md section 6.5: a file's folder loses its middle, so the date stays.
    if (description !== null && item.shortensInMiddle === true)
        description.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
    content.add_child(text);
    const badge = badgeLabel(item.badge);
    if (badge !== null) content.add_child(badge);
    const described = [description, badge].filter((label) => label !== null);
    return { content, kind, name, described };
}

const ACTIONS_SLOT_NAME = 'kompas-row-actions-slot';

// NOTE: docs/architecture.md section 5.6: st_button_fake_release (st-button.c, tag 51.2) cancels
// the row's click gesture at once, so a button hidden while pressed never leaves the release to
// the row (clutter_sprite_maybe_break_implicit_grab, clutter-sprite.c, Mutter 51.2).
function actionsButton(row: St.Button): St.Button {
    const button = new St.Button({
        name: 'kompas-row-actions',
        style_class: 'kompas-row-actions button',
        accessible_name: _('Actions'),
        can_focus: false,
        visible: false,
        button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.SECONDARY,
        child: new St.Icon({
            icon_name: 'view-more-symbolic',
            style_class: 'kompas-row-actions-icon',
        }),
    });
    button.connectObject(
        'notify::pressed',
        () => {
            if (button.pressed) row.fake_release();
        },
        // Either button's click asks for the actions, as a secondary click on the row does.
        'clicked',
        () => {
            row.emit('clicked', Clutter.BUTTON_SECONDARY);
        },
        row,
    );
    return button;
}

// The slot keeps the button's room while it is hidden, so the text never shifts.
function actionsSlot(row: St.Button): St.Bin {
    return new St.Bin({
        name: ACTIONS_SLOT_NAME,
        style_class: ACTIONS_SLOT_NAME,
        y_align: Clutter.ActorAlign.CENTER,
        child: actionsButton(row),
    });
}

/** Shows or hides the actions button of `row`; a row without one is left as it is. */
export function showActionsButton(row: St.Button, shown: boolean): void {
    const last = row.get_child()?.get_last_child();
    if (!(last instanceof St.Bin) || last.name !== ACTIONS_SLOT_NAME) return;
    last.get_first_child()?.set({ visible: shown });
}

/** A result row; the caller connects its `clicked` signal. */
export function makeResultRow(item: ResultItem): St.Button {
    const { content, name, described } = rowContent(item);
    const row = new St.Button({
        name: 'kompas-row',
        style_class: 'popup-menu-item kompas-row',
        can_focus: false,
        track_hover: false,
        x_expand: true,
        button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.SECONDARY,
        child: content,
    });
    if (hasOtherActions(item.actions)) content.add_child(actionsSlot(row));
    labelRow(row, name, described);
    return row;
}

// NOTE: docs/architecture.md section 7.1: the header is the back button, its arrow in the
// kind column so the text keeps its place. libadwaita 1.10 draws back as go-previous-symbolic,
// a left arrow in adwaita-icon-theme 51.0; right to left, back points right (go-next).
/** The action list's header and back button; the caller connects its `clicked` signal. */
export function makeActionHeader(item: ResultItem, rtl: boolean): St.Button {
    const { content, kind, name, described } = rowContent(item);
    const header = new St.Button({
        name: 'kompas-action-header',
        style_class: 'popup-menu-item kompas-row kompas-action-header',
        can_focus: false,
        track_hover: false,
        x_expand: true,
        accessible_name: _('Back'),
        child: content,
    });
    kind.icon_name = rtl ? 'go-next-symbolic' : 'go-previous-symbolic';
    describeRow(header, [name, ...described]);
    return header;
}

/** An action row; the caller connects its `clicked` signal. */
export function makeActionRow(
    action: ActionId,
    item: ResultItem,
    previewShown: boolean,
): St.Button {
    const label = new St.Label({
        text: actionLabel(action, item, previewShown),
        name: 'kompas-action-label',
        style_class: 'kompas-action-label',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const row = new St.Button({
        name: 'kompas-action-row',
        style_class: 'popup-menu-item kompas-row kompas-action-row',
        can_focus: false,
        track_hover: false,
        x_expand: true,
        child: label,
    });
    labelRow(row, label, []);
    return row;
}
