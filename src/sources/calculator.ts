import { pgettext } from 'resource:///org/gnome/shell/extensions/extension.js';

import { asksForAnswer, calculatorText } from '../lib/answer.js';

// NOTE: search-provider/search-provider.vala (gnome-calculator tag 51.1) registers this
// application id, which its search provider file declares as BusName.
export const CALCULATOR_BUS_NAME = 'org.gnome.Calculator.SearchProvider';

// The English word always works, so a calculation from a manual does too.
function ofWords(): readonly string[] {
    return ['of', pgettext('percentage of a number', 'of')];
}

/** Whether the answer row takes this query, and the provider groups leave Calculator out. */
export function asksCalculator(query: string): boolean {
    return asksForAnswer(query, ofWords());
}

/** The query as Calculator gets it. */
export function forCalculator(query: string): string {
    return calculatorText(query, ofWords());
}
