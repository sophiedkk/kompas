import { type Binding, clashLabels } from './accelerator.js';
import { describeThrown, type Report } from './contain.js';

/** The three sets of bindings the preferences window compares with (section 9.2). */
export interface BindingSets {
    gnome(): readonly Binding[];
    extensions(): Promise<readonly Binding[]>;
    portal(): readonly Binding[];
}

async function read(
    label: string,
    run: () => readonly Binding[] | Promise<readonly Binding[]>,
    report: Report,
): Promise<readonly Binding[]> {
    try {
        return await run();
    } catch (error: unknown) {
        report(`${label} failed: ${describeThrown(error)}`);
        return [];
    }
}

/**
 * Returns the label of each binding in `sets` that holds one of `own`. A set that fails is
 * reported and counts as empty, so the other two still show their clashes
 * (docs/architecture.md section 9.2).
 */
export async function findClashLabels(
    own: readonly string[],
    sets: BindingSets,
    report: Report,
): Promise<string[]> {
    const [gnome, extensions, portal] = await Promise.all([
        read('GNOME shortcuts', () => sets.gnome(), report),
        read('extension shortcuts', () => sets.extensions(), report),
        read('app shortcuts', () => sets.portal(), report),
    ]);
    return clashLabels(own, [...gnome, ...extensions, ...portal]);
}
