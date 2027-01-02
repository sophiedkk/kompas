// NOTE: provider ids are free-form, so a prefix keeps them apart from app ids (which end in
// ".desktop"), window ids (which end in digits) and command ids. No specification governs
// this: our own design. The strings are stored in the pick history file (docs/architecture.md section 8.2),
// so they never change.
const PROVIDER_PREFIX = 'provider:';
const WINDOW_PREFIX = 'window:';
const COMMAND_PREFIX = 'command:';
const SCRIPT_PREFIX = 'script:';
const ACTION_PREFIX = 'app-action:';

/** The id of the web search row: fixed, so no query reaches a log (section 10.3). */
export const WEB_SEARCH_ID = 'web-search';

/** The id of the answer row: fixed, so no calculation reaches a log (section 10.6). */
export const ANSWER_ID = 'answer';

/** The id of the row that searches through a quick link: fixed, as `WEB_SEARCH_ID` is (10.7). */
export const LINK_SEARCH_ID = 'link-search';

/** The ids of a typed address and path: fixed, so neither reaches a log (section 10.16). */
export const TYPED_ADDRESS_ID = 'typed-address';
export const TYPED_PATH_ID = 'typed-path';

/**
 * The id of a quick link: `link:` and the start of its address's checksum, so it keeps its
 * history under a new name and holds neither (section 10.7).
 */
export function linkResultId(addressChecksum: string): string {
    return `link:${addressChecksum.slice(0, 16)}`;
}

/** The id of a snippet: `snippet:` and the snippet's own id (section 10.9). */
export function snippetResultId(id: string): string {
    return `snippet:${id}`;
}

/** The id of a script: `script:` and its file name (section 10.13). */
export function scriptResultId(fileName: string): string {
    return `${SCRIPT_PREFIX}${fileName}`;
}

export function isScriptResultId(id: string): boolean {
    return id.startsWith(SCRIPT_PREFIX);
}

/** The file name in a script result id. */
export function scriptFileName(id: string): string {
    return id.slice(SCRIPT_PREFIX.length);
}

/** The id of a search provider result: `provider:<desktop id>:<result id>`. */
export function providerResultId(desktopId: string, resultId: string): string {
    return `${PROVIDER_PREFIX}${desktopId}:${resultId}`;
}

/** The id of an open window, from its Meta window id. */
export function windowResultId(windowId: number): string {
    return `${WINDOW_PREFIX}${String(windowId)}`;
}

/** The id of a command result: `command:<name>`, with the command's fixed name. */
export function commandResultId(name: string): string {
    return `${COMMAND_PREFIX}${name}`;
}

/**
 * The id of an app's action found by typing: `app-action:<desktop id>:<action id>` (section
 * 7.5). An action id holds no colon (Desktop Entry Specification, section 11).
 */
export function appActionResultId(appId: string, actionId: string): string {
    return `${ACTION_PREFIX}${appId}:${actionId}`;
}

/** The app and the action an id of `appActionResultId` names, or null for any other id. */
export function parseAppActionResultId(id: string): { appId: string; actionId: string } | null {
    if (!id.startsWith(ACTION_PREFIX)) return null;
    const named = id.slice(ACTION_PREFIX.length);
    const end = named.lastIndexOf(':');
    if (end === -1) return null;
    return { appId: named.slice(0, end), actionId: named.slice(end + 1) };
}

export function isWindowResultId(id: string): boolean {
    return id.startsWith(WINDOW_PREFIX);
}

export function isProviderResultId(id: string): boolean {
    return id.startsWith(PROVIDER_PREFIX);
}

/**
 * The `provider:<desktop id>` part of a provider result id, or null for any other id. The
 * result id after it is chosen by the provider and can hold colons, so it is cut at the
 * first colon after the desktop id.
 */
export function providerPart(id: string): string | null {
    if (!isProviderResultId(id)) return null;
    const end = id.indexOf(':', PROVIDER_PREFIX.length);
    return end === -1 ? id : id.slice(0, end);
}
