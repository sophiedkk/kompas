// The text a script asks for (docs/architecture.md section 10.13), as it is typed and as the
// script gets it.

import { displayName } from './display-name.js';

/** The most a script's text may take, in UTF-8. */
export const TEXT_BYTES = 4096;

export interface TypedText {
    /** One line, which the row shows and the script gets as it stands. */
    readonly text: string;
    /** True when what was typed is over the limit, so nothing runs. */
    readonly tooLong: boolean;
}

// NOTE: docs/architecture.md section 10.13: what is typed is measured, so a paste that the
// entry cut never counts as short enough. No specification governs this: our own design.
export function typedText(typed: string): TypedText {
    return {
        text: displayName(typed.replaceAll('\r\n', '\n')),
        tooLong: new TextEncoder().encode(typed).length > TEXT_BYTES,
    };
}
