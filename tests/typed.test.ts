import { describe, expect, it, vi } from 'vitest';

import { type HostRules, readTyped, type Typed } from '../src/lib/typed.js';

const HOME = '/home/invented';

// The endings libsoup's list holds for these cases; `hasDomain` needs a name before one.
const SUFFIXES = ['org', 'com', 'co.uk', 'md', 'sh', 'py', 'rs', 'pl', 'so', 'cc', 'app', 'run'];
const MORE_SUFFIXES = ['zip', 'mov', 'ml', 'mk', 'ps', 'pm', 'io', 'xn--p1ai'];

// What g_hostname_to_ascii of GLib 2.90.2 returns for these hosts.
const ASCII_FORMS: Readonly<Record<string, string>> = {
    'bücher.example.org': 'xn--bcher-kva.example.org',
    'BÜCHER.example.org': 'xn--bcher-kva.example.org',
    'аpple.com': 'xn--pple-43d.com',
    'ｅxample.org': 'example.org',
    'example。org': 'example.org',
    'exａmple.org／x': 'example.org/x',
    'a＠example.org': 'a@example.org',
    'a％41.org': 'a%41.org',
    'a﹕80.org': 'a:80.org',
    '℀.org': 'a/c.org',
    '⒈.org': '1..org',
    '１９２.168.0.1': '192.168.0.1',
    'İstanbul.example.org': 'xn--istanbul-o9a.example.org',
};

const rules: HostRules = {
    toAscii: (host) => ASCII_FORMS[host] ?? null,
    hasDomain: (host) => {
        const bare = host.replace(/\.$/, '');
        return [...SUFFIXES, ...MORE_SUFFIXES].some(
            (suffix) => bare.endsWith(`.${suffix}`) && bare.length > suffix.length + 1,
        );
    },
};

const read = (text: string): Typed | null => readTyped(text, HOME, rules);
const first = (address: string): Typed => ({ kind: 'address', address, position: 'first' });
const offered = (address: string, waits = false): Typed => ({
    kind: 'address',
    address,
    position: 'offered',
    waits,
});
const path = (typed: string, full = typed): Typed => ({ kind: 'path', typed, path: full });

describe('an address with http or https', () => {
    it.each([
        'http://example.org',
        'https://example.org',
        'HTTPS://EXAMPLE.ORG/Path',
        'http://intranet',
        'http://localhost:8080/x?y=1#z',
        'http://192.168.0.1',
        'http://[::1]',
        'https://[2001:db8::1]:8443/a',
        'https://example.org./',
        'https://example.org:65535',
        'https://example.org/a%20b?c=%2F',
        'https://example.org/@somebody',
        'https://example.org/?mail=a@b.org',
        'https://example.org/é',
        'https://my_host.example.org',
        'https://example.org?q',
        'https://example.org#top',
    ])('opens %s as typed, above everything', (text) => {
        expect(read(text)).toEqual(first(text));
    });

    it('drops the white space around it', () => {
        expect(read('  https://example.org \n')).toEqual(first('https://example.org'));
    });

    it('shows and opens a host with other letters in its ASCII form', () => {
        expect(read('https://аpple.com/x')).toEqual(first('https://xn--pple-43d.com/x'));
        expect(read('HTTP://bücher.example.org:81')).toEqual(
            first('HTTP://xn--bcher-kva.example.org:81'),
        );
    });
});

describe('a host without a scheme', () => {
    it.each([
        ['example.org', 'https://example.org'],
        ['Example.ORG', 'https://example.org'],
        ['www.example.co.uk', 'https://www.example.co.uk'],
        ['example.org:8080', 'https://example.org:8080'],
        ['Example.org/Some/Path?Q=A#B', 'https://example.org/Some/Path?Q=A#B'],
        ['example.org/a%20b', 'https://example.org/a%20b'],
        ['example.org/@somebody', 'https://example.org/@somebody'],
        ['example.org.', 'https://example.org.'],
        ['аpple.com', 'https://xn--pple-43d.com'],
        ['BÜCHER.example.org', 'https://xn--bcher-kva.example.org'],
        ['İstanbul.example.org', 'https://xn--istanbul-o9a.example.org'],
        ['ｅxample.org', 'https://example.org'],
        ['example。org', 'https://example.org'],
    ])('offers %s as %s', (text, address) => {
        expect(read(text)).toEqual(offered(address));
    });

    it.each([
        ['localhost', 'http://localhost'],
        ['LocalHost:3000/x', 'http://localhost:3000/x'],
        ['192.168.1.1', 'http://192.168.1.1'],
        ['10.0.0.255:8080', 'http://10.0.0.255:8080'],
        ['１９２.168.0.1', 'http://192.168.0.1'],
    ])('offers %s with http', (text, address) => {
        expect(read(text)).toEqual(offered(address));
    });

    it.each([
        'notes.md',
        'build.sh',
        'main.py',
        'lib.rs',
        'script.pl',
        'libx.so',
        'file.cc',
        'Some.App',
        'setup.run',
        'photos.zip',
        'clip.mov',
        'parser.ml',
        'rules.mk',
        'poster.ps',
        'Module.pm',
        'notes.MD',
        'notes.md.',
        'example.sh/install',
    ])('waits for Down at %s, an ending files have', (text) => {
        expect(read(text)).toMatchObject({ position: 'offered', waits: true });
    });
});

describe('a path', () => {
    it.each(['/', '/tmp', '/invented/with space/a\\b', '//server/share', '/a%2e%2e/b@c'])(
        'checks %s',
        (text) => {
            expect(read(text)).toEqual(path(text));
        },
    );

    it('puts the home folder in place of ~', () => {
        expect(read(' ~/Documents ')).toEqual(path('~/Documents', `${HOME}/Documents`));
        expect(read('~/')).toEqual(path('~/', `${HOME}/`));
    });

    it.each(['~', '~invented/x', './notes', '../notes', 'Documents/notes'])(
        'does not read %s as a path',
        (text) => {
            expect(read(text)).toBeNull();
        },
    );
});

describe('text that gives no row', () => {
    it.each([
        // Nothing, and words that are no address.
        '',
        '   ',
        'firefox',
        'e.g',
        '3.14',
        'report.txt',
        'foo.local',
        '.org',
        '.example.org',
        'example..org',
        'example.org..',
        '-',
        '_._',
        'co.uk',
        // Other schemes.
        'javascript:alert(1)',
        'JAVASCRIPT://example.org/%0aalert(1)',
        'data:text/html,<b>x</b>',
        'data:text/html;base64,eA==',
        'file:///etc/passwd',
        'file:/etc/passwd',
        'ssh://example.org',
        'ssh:example.org',
        'ftp://example.org',
        'vbscript:msgbox',
        'mailto:somebody@example.org',
        'magnet:?xt=urn:x',
        'https:/example.org',
        'https:example.org',
        'https//example.org',
        '://example.org',
        // A host that is missing or broken.
        'http://',
        'https:///path',
        'http://:80',
        'http://.',
        'http://a..b',
        'http://exa<mple.org',
        'http://example.org,',
        'http://ex"ample.org',
        'http://[::1',
        'http://[nothex]',
        'http://[1234]',
        'http://[::1]x',
        'http://[fe80::1%25eth0]',
        '[::1]',
        '::1',
        '256.1.1.1',
        '192.168.001.1',
        '1.2.3',
        // Ports.
        'example.org:',
        'example.org:0',
        'example.org:65536',
        'example.org:123456',
        'example.org:80a',
        'example.org:-1',
        // A user name or password, and % in the host.
        'somebody@example.org',
        'example.org@evil.com',
        'http://example.org@evil.com',
        'http://user:secret@example.org',
        'https://example.org%2f@evil.com',
        'http://exam%70le.org',
        'exam%70le.org',
        'a＠example.org',
        'a％41.org',
        'a﹕80.org',
        'exａmple.org／x',
        '℀.org',
        '⒈.org',
        // White space and backslashes in an address.
        'exa mple.org',
        'https://example.org/a b',
        'https://example.org\\@evil.com',
        'https:\\\\example.org',
        'example.org\\path',
        'https://example.org/a\u00a0b',
        'https://example.org/a\u2028b',
        // A host that has no ASCII form.
        'ñ.example.org',
    ])('refuses %j', (text) => {
        expect(read(text)).toBeNull();
    });

    // Controls and formatting characters, bidirectional ones and joiners among them.
    const marks = ['\u0000', '\u0007', '\t', '\n', '\u007f', '\u0085', '\u00ad', '\u061c'];
    const formats = ['\u200b', '\u200e', '\u202a', '\u202e', '\u2066', '\u2069'];

    it.each([...marks, ...formats])('refuses an address or a path that holds %j', (mark) => {
        for (const text of [`exam${mark}ple.org`, `https://example.org/${mark}x`, `/a${mark}b`])
            expect(read(text)).toBeNull();
    });

    it.each(['\u200c', '\u200d'])('takes the joiner %j in a path, not in an address', (joiner) => {
        expect(read(`/a${joiner}b`)).toEqual(path(`/a${joiner}b`));
        for (const text of [`exam${joiner}ple.org`, `https://example.org/${joiner}x`])
            expect(read(text)).toBeNull();
    });

    it('refuses a host longer than a name can be, and a label longer than 63', () => {
        expect(read(`http://${'a.'.repeat(127)}org`)).toBeNull();
        expect(read(`${'a'.repeat(64)}.org`)).toBeNull();
        expect(read(`${'a'.repeat(63)}.org`)).not.toBeNull();
    });

    it('asks no conversion for a host that is too long', () => {
        const toAscii = vi.fn(() => null);
        readTyped(`${'é'.repeat(300)}.org`, HOME, { ...rules, toAscii });
        expect(toAscii).not.toHaveBeenCalled();
    });

    it('refuses an ASCII form that is longer than a name can be', () => {
        const toAscii = (): string => `${'a.'.repeat(127)}org`;
        expect(readTyped('é.org', HOME, { ...rules, toAscii })).toBeNull();
    });

    // A quadratic step over 1,000,000 characters would pass Vitest's 5 s limit.
    it.each([
        'a'.repeat(1_000_000),
        'a.'.repeat(500_000),
        `https://${'a'.repeat(1_000_000)}`,
        `https://example.org:${'1'.repeat(1_000_000)}`,
        `[${':'.repeat(1_000_000)}`,
        `${' '.repeat(500_000)}x${' '.repeat(500_000)}y`,
    ])('reads very long text in linear time (case %#)', (text) => {
        expect(read(text)).toBeNull();
    });
});
