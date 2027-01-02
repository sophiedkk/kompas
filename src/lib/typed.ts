// Reads an address or a path out of the typed text (docs/architecture.md section 10.16). The
// text can be pasted from a web page, so each form is listed and everything else gives null.
// NOTE: no specification governs the forms, the endings or the limits: our own design.

// RFC 1035, 2.3.4, limits a name to 255 octets, which is 253 characters of text, and a
// label to 63. It also keeps the IDNA conversion of a pasted text short.
const HOST_LENGTH = 253;
const LABEL_LENGTH = 63;
const PORT_LIMIT = 65535;
// Endings that files have too, so such a host waits for Down.
const FILE_ENDINGS = new Set([
    'md',
    'sh',
    'py',
    'rs',
    'pl',
    'so',
    'cc',
    'app',
    'run',
    'zip',
    'mov',
    'ml',
    'mk',
    'ps',
    'pm',
]);

const FORBIDDEN = /[\p{Cc}\p{Cf}]/u;
// File names use the zero-width joiners: Persian words hold U+200C, and emoji U+200D.
const JOINERS = /[\u200c\u200d]/g;
const SCHEME = /^https?:\/\//i;
const SPACE_OR_BACKSLASH = /[\s\\]/u;
const ASCII = /^[\x21-\x7e]*$/;
const HOST_CHARACTERS = /^[A-Za-z0-9._-]+$/;
const IPV6 = /^\[[0-9A-Fa-f:.]{2,45}\]$/;
const IPV4_PART = /^(?:0|[1-9]\d{0,2})$/;

/** What the host rules need of GLib and libsoup. */
export interface HostRules {
    /** The ASCII form of a host, or null when it has none. */
    toAscii(host: string): string | null;
    /** True when a lowercase ASCII host is a domain on the public suffix list or under one. */
    hasDomain(host: string): boolean;
}

/** What the text stands for. */
export type Typed =
    | { readonly kind: 'address'; readonly address: string; readonly position: 'first' }
    | {
          readonly kind: 'address';
          readonly address: string;
          readonly position: 'offered';
          /** True when Kompas does not select the row itself. */
          readonly waits: boolean;
      }
    | { readonly kind: 'path'; readonly typed: string; readonly path: string };

/** The authority of an address and what follows it. */
interface Split {
    readonly host: string;
    /** Empty, or `:` and the port. */
    readonly port: string;
    readonly tail: string;
}

function validPort(port: string): boolean {
    if (port === '') return true;
    const digits = /^:(\d{1,5})$/.exec(port)?.[1];
    const value = Number(digits);
    return digits !== undefined && value > 0 && value <= PORT_LIMIT;
}

// Where the port starts: behind the brackets of an IPv6 address, else at the first colon.
function hostEnd(authority: string): number {
    if (authority.startsWith('[')) return authority.indexOf(']') + 1;
    const colon = authority.indexOf(':');
    return colon === -1 ? authority.length : colon;
}

// A user name, a password or a `%` in the host can make an address look like another site.
function split(rest: string): Split | null {
    const end = rest.search(/[/?#]/);
    const authority = end === -1 ? rest : rest.slice(0, end);
    if (authority.includes('@')) return null;
    const at = hostEnd(authority);
    const host = authority.slice(0, at);
    const port = authority.slice(at);
    if (host === '' || host.length > HOST_LENGTH || host.includes('%') || !validPort(port))
        return null;
    return { host, port, tail: rest.slice(authority.length) };
}

// NOTE: g_hostname_to_ascii (glib/ghostutils.c, GLib 2.90.2) normalizes with NFKC, which turns
// full-width `／`, `＠`, `％` and `：` into their ASCII forms, so the result is checked again.
function asciiName(host: string, rules: HostRules): string | null {
    const ascii = ASCII.test(host) ? host : rules.toAscii(host);
    if (ascii === null || ascii.length > HOST_LENGTH || !HOST_CHARACTERS.test(ascii)) return null;
    const labels = ascii.split('.');
    // A name may end in one dot, which roots it.
    if (labels.length > 1 && labels.at(-1) === '') labels.pop();
    const whole = labels.every((label) => label !== '' && label.length <= LABEL_LENGTH);
    return whole && /[A-Za-z0-9]/.test(ascii) ? ascii : null;
}

function isIpv4(host: string): boolean {
    const parts = host.split('.');
    return parts.length === 4 && parts.every((part) => IPV4_PART.test(part) && Number(part) < 256);
}

function withScheme(text: string, scheme: string, rules: HostRules): Typed | null {
    const found = split(text.slice(scheme.length));
    if (found === null) return null;
    const { host, port, tail } = found;
    const name = host.startsWith('[') ? ipv6(host) : asciiName(host, rules);
    if (name === null) return null;
    const address = name === host ? text : `${scheme}${name}${port}${tail}`;
    return { kind: 'address', address, position: 'first' };
}

function ipv6(host: string): string | null {
    return IPV6.test(host) && host.includes(':') ? host : null;
}

function offered(scheme: string, { host, port, tail }: Split, waits: boolean): Typed {
    const address = `${scheme}://${host}${port}${tail}`;
    return { kind: 'address', address, position: 'offered', waits };
}

function withoutScheme(text: string, rules: HostRules): Typed | null {
    const found = split(text);
    if (found === null) return null;
    const host = asciiName(found.host, rules)?.toLowerCase();
    if (host === undefined) return null;
    const named = { ...found, host };
    if (host === 'localhost' || isIpv4(host)) return offered('http', named, false);
    if (!rules.hasDomain(host)) return null;
    const ending = host.replace(/\.$/, '').split('.').at(-1) ?? '';
    return offered('https', named, FILE_ENDINGS.has(ending));
}

/**
 * The address or path `text` stands for, or null. A path is the absolute one to check, and
 * `home` stands for its `~`.
 */
export function readTyped(text: string, home: string, rules: HostRules): Typed | null {
    const typed = text.trim();
    if (typed === '' || FORBIDDEN.test(typed.replace(JOINERS, ''))) return null;
    if (typed.startsWith('/')) return { kind: 'path', typed, path: typed };
    if (typed.startsWith('~/')) return { kind: 'path', typed, path: `${home}${typed.slice(1)}` };
    if (SPACE_OR_BACKSLASH.test(typed) || FORBIDDEN.test(typed)) return null;
    const scheme = SCHEME.exec(typed)?.[0];
    return scheme === undefined ? withoutScheme(typed, rules) : withScheme(typed, scheme, rules);
}
