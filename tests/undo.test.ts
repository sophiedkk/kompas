import { describe, expect, it } from 'vitest';

import { UndoList } from '../src/lib/undo.js';

describe('UndoList', () => {
    it('runs the undos newest first', () => {
        const ran: string[] = [];
        const list = new UndoList(() => undefined);
        list.add('first', () => ran.push('first'));
        list.add('second', () => ran.push('second'));
        list.add('third', () => ran.push('third'));
        list.runAll();
        expect(ran).toEqual(['third', 'second', 'first']);
    });

    it('runs the undos after a throwing one', () => {
        const ran: string[] = [];
        const list = new UndoList(() => undefined);
        list.add('first', () => ran.push('first'));
        list.add('broken', () => {
            throw new Error('invented failure');
        });
        list.add('third', () => ran.push('third'));
        list.runAll();
        expect(ran).toEqual(['third', 'first']);
    });

    it('reports a throwing undo by its label, without the error message', () => {
        const reports: string[] = [];
        const list = new UndoList((message) => reports.push(message));
        list.add('popup', () => {
            throw new Error('typed text');
        });
        list.runAll();
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain('undoing popup failed: Error');
        expect(reports[0]).not.toContain('typed text');
    });

    it('runs each undo once', () => {
        let count = 0;
        const list = new UndoList(() => undefined);
        list.add('counter', () => {
            count += 1;
        });
        list.runAll();
        list.runAll();
        expect(count).toBe(1);
    });

    it('does nothing for an empty list', () => {
        const reports: string[] = [];
        new UndoList((message) => reports.push(message)).runAll();
        expect(reports).toEqual([]);
    });
});
