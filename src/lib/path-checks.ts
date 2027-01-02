/** How many checks run at once (docs/architecture.md section 10.16). */
export const CHECK_LIMIT = 2;

interface Request<T> {
    readonly path: string;
    readonly answer: (result: T) => void;
    readonly number: number;
}

// What a hung check of `path` holds back, without its last slash: the folder it is typed in, or
// the path itself directly in `/`, where a folder that hangs is a mount of its own.
function heldBy(path: string): string {
    const folder = path.slice(0, path.lastIndexOf('/'));
    return folder === '' ? path : folder;
}

/**
 * Runs the checks of typed paths, at most `CHECK_LIMIT` at once, and answers only the last one
 * asked (docs/architecture.md section 10.16). A check that hangs keeps its place: cancelling
 * would not free the thread of its call (g_task_run_in_thread, gio/gfile.c, GLib 2.90.2).
 * Typing on in a folder that hangs would fill every place, so a path in the folder of one
 * being checked, that folder itself, or one below it waits for that check. A folder further
 * up does not wait.
 */
export class LatestChecks<T> {
    readonly #check: (path: string) => Promise<T>;
    readonly #failed: (thrown: unknown) => void;
    readonly #running = new Set<Request<T>>();
    // The one request that waits for a free place; a newer one takes it.
    #waiting: Request<T> | null = null;
    #asked = 0;

    constructor(check: (path: string) => Promise<T>, failed: (thrown: unknown) => void) {
        this.#check = check;
        this.#failed = failed;
    }

    /** Checks `path` now or when a place is free, and drops the request before it. */
    ask(path: string, answer: (result: T) => void): void {
        this.#waiting = { path, answer, number: ++this.#asked };
        this.#runWaiting();
    }

    /** Drops the waiting request, and the answers of the checks that still run. */
    drop(): void {
        this.#asked++;
        this.#waiting = null;
    }

    #runWaiting(): void {
        const next = this.#waiting;
        if (next === null || this.#running.size >= CHECK_LIMIT) return;
        const asked = `${next.path}/`;
        for (const { path } of this.#running) if (asked.startsWith(`${heldBy(path)}/`)) return;
        this.#waiting = null;
        this.#run(next);
    }

    #run(request: Request<T>): void {
        this.#running.add(request);
        new Promise<T>((resolve) => {
            resolve(this.#check(request.path));
        })
            .then((result) => {
                if (request.number === this.#asked) request.answer(result);
            })
            .catch(this.#failed)
            .finally(() => {
                this.#running.delete(request);
                this.#runWaiting();
            });
    }
}
