import { placeWindows } from '../lib/windows.js';
import type { ResultItem, ResultSource } from '../popup.js';
import type { AppSource } from './apps.js';
import type { WindowSource } from './windows.js';

// TODO(#12): read the limit from the max-results setting.
const MAX_RESULTS = 8;

/** Apps with each matching window placed next to its app (docs/architecture.md section 8.1). */
export class CombinedSource implements ResultSource {
    readonly #apps: AppSource;
    readonly #windows: WindowSource;

    constructor(apps: AppSource, windows: WindowSource) {
        this.#apps = apps;
        this.#windows = windows;
    }

    search(query: string): readonly ResultItem[] {
        const apps = this.#apps.search(query, MAX_RESULTS);
        const windows = this.#windows.search(query, MAX_RESULTS);
        return placeWindows(apps, windows, MAX_RESULTS);
    }
}
