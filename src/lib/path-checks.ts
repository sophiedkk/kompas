/** How many checks run at once (docs/architecture.md section 10.16). */
export const CHECK_LIMIT = 2;

interface Request<T> {
    readonly path: string;
    readonly answer: (result: T) => void;
    readonly number: number;
}

/**
 * Runs the checks of typed paths, at most `CHECK_LIMIT` at once, and answers only the last one
 * asked (docs/architecture.md section 10.16). A check that hangs keeps its place: cancelling
 * would not free the thread of its call (g_task_run_in_thread, gio/gfile.c, GLib 2.90.2).
 */
export class LatestChecks<T> {
    readonly #check: (path: string) => Promise<T>;
    readonly #failed: (thrown: unknown) => void;
    #running = 0;
    // The one request that waits for a free place; a newer one takes it.
    #waiting: Request<T> | null = null;
    #asked = 0;

    constructor(check: (path: string) => Promise<T>, failed: (thrown: unknown) => void) {
        this.#check = check;
        this.#failed = failed;
    }

    /** Checks `path` now or when a place is free, and drops the request before it. */
    ask(path: string, answer: (result: T) => void): void {
        const request = { path, answer, number: ++this.#asked };
        if (this.#running < CHECK_LIMIT) this.#run(request);
        else this.#waiting = request;
    }

    /** Drops the waiting request, and the answers of the checks that still run. */
    drop(): void {
        this.#asked++;
        this.#waiting = null;
    }

    #run(request: Request<T>): void {
        this.#running++;
        new Promise<T>((resolve) => {
            resolve(this.#check(request.path));
        })
            .then((result) => {
                if (request.number === this.#asked) request.answer(result);
            })
            .catch(this.#failed)
            .finally(() => {
                this.#running--;
                const next = this.#waiting;
                this.#waiting = null;
                if (next !== null) this.#run(next);
            });
    }
}
