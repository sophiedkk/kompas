import { describeThrown, type Report } from './contain.js';

/**
 * The undo steps of `enable()` (docs/architecture.md section 4.2). Each resource registers
 * its undo as it is created, and `runAll()` runs them newest first, so the order of
 * `disable()` mirrors the order of `enable()` by construction.
 */
export class UndoList {
    readonly #steps: { readonly label: string; readonly undo: () => void }[] = [];
    readonly #report: Report;

    /** `report` gets one message for each undo that throws. */
    constructor(report: Report) {
        this.#report = report;
    }

    /** `label` names the resource in the log line, so it must carry no user data. */
    add(label: string, undo: () => void): void {
        this.#steps.push({ label, undo });
    }

    /** Runs and drops every undo, newest first. An undo that throws is reported, and the rest run. */
    runAll(): void {
        for (const step of this.#steps.splice(0).reverse()) {
            try {
                step.undo();
            } catch (error: unknown) {
                this.#report(`undoing ${step.label} failed: ${describeThrown(error)}`);
            }
        }
    }
}
