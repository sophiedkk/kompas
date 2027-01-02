import { describe, expect, it } from 'vitest';

import { asksForAnswer, calculatorText, pickAnswer } from '../src/lib/answer.js';

const WORDS = ['of', 'van'];

describe('asksForAnswer', () => {
    it.each([
        '2+2',
        '(3+4)*2.5',
        '2 - 1',
        '7 × 6',
        '9 ÷ 3',
        '5 − 2',
        '-5+3',
        '50%*2',
        '5!+1',
        '15% of 80',
        '15 % of 80',
        '15% van 80',
        '15% OF 80',
        '15%*80',
        'sqrt(2)',
        '√16',
        '5!',
        '2^10',
        '2²+1',
        '10 km in miles',
        '5km in mi',
        '20 °C in °F',
        '-40 °C in °F',
        '5 km tot mi',
        '100 € in $',
        '90 km/h in mph',
        '1,5+1',
        '24/7',
        '0,5-1',
        '  2+2  ',
    ])('takes %j', (query) => {
        expect(asksForAnswer(query, WORDS)).toBe(true);
    });

    it.each([
        '',
        'g',
        '4k',
        'k-9',
        'g-2',
        'e-4',
        'h(1)',
        'R-2',
        '7-zip',
        '7-zip for linux',
        'c++',
        '2026-12-23',
        '23-12-2026',
        '23/12/2026',
        '23.12.2026',
        '1-2-26',
        'report 2026-12-23',
        '06-12345678',
        '020-1234567',
        '!w 5',
        '!w 2+2',
        ';2+2',
        '  ;5 km in miles',
        'firefox',
        '42',
        '50%',
        '15% off',
        '5 km',
        'windows 11',
        'report (2)',
    ])('refuses %j', (query) => {
        expect(asksForAnswer(query, WORDS)).toBe(false);
    });

    it('refuses a text of more than 256 characters', () => {
        const sum = `${'1+'.repeat(127)}11`;
        expect(asksForAnswer(sum, WORDS)).toBe(true);
        expect(asksForAnswer(`${sum}1`, WORDS)).toBe(false);
    });

    it('takes the translated word only when it is given', () => {
        expect(asksForAnswer('15% van 80', ['of'])).toBe(false);
    });

    it('takes a translated word that holds regular expression characters literally', () => {
        expect(asksForAnswer('15% d.i. 80', ['of', 'd.i.'])).toBe(true);
        expect(asksForAnswer('15% dxix 80', ['of', 'd.i.'])).toBe(false);
    });
});

describe('calculatorText', () => {
    it.each([
        ['15% of 80', '15%*80'],
        ['15% van 80', '15%*80'],
        ['15 % Of 80', '15 %*80'],
        ['12,5% of (40+8)', '12,5%*(40+8)'],
        ['10% of 20% of 300', '10%*20%*300'],
    ])('rewrites %j', (query, sent) => {
        expect(calculatorText(query, WORDS)).toBe(sent);
    });

    it.each(['2+2', '10 km in miles', '15% off'])('leaves %j as typed', (query) => {
        expect(calculatorText(query, WORDS)).toBe(query);
    });

    it('collapses white space, so pasted line breaks reach Calculator as spaces', () => {
        expect(calculatorText(' 2 +\n2 ', WORDS)).toBe('2 + 2');
    });
});

function meta(id: string, clipboardText: string | null) {
    return { id, name: `Invented ${id}`, description: null, clipboardText };
}

describe('pickAnswer', () => {
    const open = meta('open-in-calculator-2+2', null);

    it('takes the answer and the open entry', () => {
        const answer = meta('2+2', '4');
        expect(pickAnswer([answer, open])).toEqual({ answer, clipboardText: '4', open });
    });

    it('does without an open entry', () => {
        expect(pickAnswer([meta('2+2', '4')])?.open).toBeNull();
    });

    it('gives nothing for empty metas', () => {
        expect(pickAnswer([])).toBeNull();
    });

    it('gives nothing without clipboard text', () => {
        expect(pickAnswer([meta('2+2', null), open])).toBeNull();
    });

    it('gives nothing for an empty clipboard text', () => {
        expect(pickAnswer([meta('2+2', '')])).toBeNull();
    });
});
