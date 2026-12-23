/** The URI work GLib does for a web search address; the adapter hands it in. */
export interface AddressParts {
    /** `text` with everything but the unreserved characters percent-encoded. */
    escape(text: string): string;
    /** The scheme of `address`, or null when it does not parse as a URI. */
    scheme(address: string): string | null;
}

const PLACEHOLDER = '%s';

// The address `template` gives for the encoded query, or null when the template is invalid:
// `%s` exactly once, and an http or https address once filled in (docs/architecture.md 10.3).
function fill(template: string, encoded: string, parts: AddressParts): string | null {
    const pieces = template.split(PLACEHOLDER);
    if (pieces.length !== 2) return null;
    const address = pieces.join(encoded);
    const scheme = parts.scheme(address);
    return scheme === 'http' || scheme === 'https' ? address : null;
}

/** True when `template` can be saved as the web search address (section 10.3). */
export function isSearchTemplate(template: string, parts: AddressParts): boolean {
    return fill(template, 'kompas', parts) !== null;
}

/** What `searchAddress` builds an address from. */
export interface AddressRequest {
    readonly query: string;
    /** The value of the setting. */
    readonly template: string;
    /** The schema's default, used when `template` is invalid. */
    readonly fallback: string;
}

/**
 * The address that searches for the trimmed query (section 10.3). `onInvalid` runs when the
 * template is refused and the fallback is used.
 */
export function searchAddress(
    request: AddressRequest,
    parts: AddressParts,
    onInvalid: () => void,
): string {
    const encoded = parts.escape(request.query.trim());
    const address = fill(request.template, encoded, parts);
    if (address !== null) return address;
    onInvalid();
    return request.fallback.split(PLACEHOLDER).join(encoded);
}

/**
 * The web search row's text: `sentence` with the query in place of `%s`, on one line, because
 * pasted text can hold line breaks and a row is one line high (section 10.3).
 */
export function searchLabel(sentence: string, query: string): string {
    const shown = query.trim().replace(/\s+/g, ' ');
    // A function, so a `$` in the query is not read as a replacement pattern.
    return sentence.replace(PLACEHOLDER, () => shown);
}
