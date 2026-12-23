import type { CommandState } from './actions.js';
import { contained, type Report } from './contain.js';

/** What the command source asks of a module; `CommandModule` adds the rest. */
export interface ModuleCalls {
    readonly id: string;
    state(): CommandState | null;
    open(changed: () => void): void;
    close(): void;
    destroy(): void;
}

// NOTE: docs/architecture.md section 4.7: a call that throws is logged by name and adds
// nothing, so one failing command cannot take the others with it.

/** The state of `module`, or null (not listed) when reading it throws. */
export function readState(module: ModuleCalls, report: Report): CommandState | null {
    return contained(`${module.id} state`, () => module.state(), null, report);
}

/** Opens every module; one that throws is logged and the rest still open. */
export function openModules(
    modules: readonly ModuleCalls[],
    changed: (module: ModuleCalls) => void,
    report: Report,
): void {
    for (const module of modules) {
        contained(
            `${module.id} open`,
            () => {
                module.open(() => {
                    changed(module);
                });
            },
            undefined,
            report,
        );
    }
}

/** Closes or destroys every module; one that throws is logged and the rest still go. */
export function releaseModules(
    modules: readonly ModuleCalls[],
    call: 'close' | 'destroy',
    report: Report,
): void {
    for (const module of modules) {
        contained(
            `${module.id} ${call}`,
            () => {
                module[call]();
            },
            undefined,
            report,
        );
    }
}
