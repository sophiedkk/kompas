// An invented search provider under GNOME Calculator's bus name, on the shell's own session
// connection (docs/architecture.md sections 10.6 and 13.2). scripts/test-shell.fish writes its
// .ini file; the replies have the shape of search-provider.vala (gnome-calculator tag 51.1).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { PROVIDER_XML, providerObjectPath } from './fake-providers.js';
import { waitFor } from './helpers.js';

const BUS_NAME = 'org.gnome.Calculator.SearchProvider';
export const CALCULATOR_PROVIDER = 'org.gnome.Calculator.desktop';
export const OPEN_PREFIX = 'open-in-calculator-';
export const OPEN_LABEL = 'Open in Calculator';
export const CALCULATOR_ERROR = 'local.kompas.Error.Calculator';

// The invented results by equation; a word that is no calculation also has one, as "g" does.
const RESULTS = new Map([
    ['2+2', '4'],
    ['6*7', '42'],
    ['15%*80', '12'],
    ['kompasconstant', '9.80665'],
    ['kompasroot(16)', '4'],
]);

// `failing` names the method that answers with a D-Bus error, `emptyMetas` answers
// GetResultMetas with no entry, and `held` keeps GetInitialResultSet until release().
export const calculator = { asked: [], activated: [], pending: [], held: false, emptyMetas: false, failing: null };

calculator.release = () => {
    for (const reply of calculator.pending.splice(0)) reply();
};

export function resetCalculator() {
    calculator.release();
    Object.assign(calculator, { held: false, emptyMetas: false, failing: null });
    calculator.asked.length = 0;
    calculator.activated.length = 0;
}

function fails(method, invocation) {
    if (calculator.failing !== method) return false;
    invocation.return_dbus_error(CALCULATOR_ERROR, 'secret detail of the calculation');
    return true;
}

function answerMeta(equation) {
    return {
        id: new GLib.Variant('s', equation),
        name: new GLib.Variant('s', equation),
        description: new GLib.Variant('s', ` = ${RESULTS.get(equation)}`),
        icon: new GLib.Variant('s', 'edit-copy-symbolic'),
        clipboardText: new GLib.Variant('s', RESULTS.get(equation)),
    };
}

function openMeta(id) {
    return { id: new GLib.Variant('s', id), name: new GLib.Variant('s', OPEN_LABEL) };
}

function resultSet(terms, invocation) {
    const equation = terms.join(' ');
    calculator.asked.push(equation);
    if (fails('GetInitialResultSet', invocation)) return;
    const ids = RESULTS.has(equation) ? [equation, `${OPEN_PREFIX}${equation}`] : [];
    const reply = () => invocation.return_value(new GLib.Variant('(as)', [ids]));
    if (calculator.held) calculator.pending.push(reply);
    else reply();
}

const exported = Gio.DBusExportedObject.wrapJSObject(PROVIDER_XML, {
    GetInitialResultSetAsync([terms], invocation) {
        resultSet(terms, invocation);
    },
    GetSubsearchResultSetAsync([, terms], invocation) {
        resultSet(terms, invocation);
    },
    GetResultMetasAsync([ids], invocation) {
        if (fails('GetResultMetas', invocation)) return;
        const metas = calculator.emptyMetas ? [] : ids.map((id) => (id.startsWith(OPEN_PREFIX) ? openMeta(id) : answerMeta(id)));
        invocation.return_value(new GLib.Variant('(aa{sv})', [metas]));
    },
    ActivateResultAsync([id, terms], invocation) {
        calculator.activated.push({ id, terms });
        if (!fails('ActivateResult', invocation)) invocation.return_value(null);
    },
    LaunchSearchAsync(_params, invocation) {
        invocation.return_value(null);
    },
});

let owner = 0;

export async function ownCalculatorName() {
    let owned = false;
    owner = Gio.bus_own_name_on_connection(Gio.DBus.session, BUS_NAME, Gio.BusNameOwnerFlags.NONE, () => {
        owned = true;
    }, null);
    await waitFor(`the bus name ${BUS_NAME}`, () => owned);
}

export function releaseCalculatorName() {
    Gio.bus_unown_name(owner);
}

export async function startFakeCalculator() {
    exported.export(Gio.DBus.session, providerObjectPath('kompas-calculator-provider.ini'));
    await ownCalculatorName();
}

export const ANSWER_ID = 'answer';
