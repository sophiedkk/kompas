// NOTE: provider ids are free-form, so a prefix keeps them apart from app ids (which end in
// ".desktop") and window ids (which end in digits). No specification governs this: our own
// design. The strings are stored in the pick history file (docs/architecture.md section 8.2),
// so they never change.
const PROVIDER_PREFIX = 'provider:';
const WINDOW_PREFIX = 'window:';

/** The id of a search provider result: `provider:<desktop id>:<result id>`. */
export function providerResultId(desktopId: string, resultId: string): string {
    return `${PROVIDER_PREFIX}${desktopId}:${resultId}`;
}

/** The id of an open window, from its Meta window id. */
export function windowResultId(windowId: number): string {
    return `${WINDOW_PREFIX}${String(windowId)}`;
}

export function isProviderResultId(id: string): boolean {
    return id.startsWith(PROVIDER_PREFIX);
}

export function isWindowResultId(id: string): boolean {
    return id.startsWith(WINDOW_PREFIX);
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
