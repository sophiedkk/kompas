import { describe, expect, it } from 'vitest';

import {
    type Adapter,
    type BluetoothProperties,
    bluetoothState,
    defaultAdapter,
    type PowerCalls,
    PowerSwitch,
} from '../src/lib/bluetooth.js';
import { SWITCH_LIMIT_MS } from '../src/lib/switch-report.js';

const HCI0 = '/org/bluez/hci0';
const HCI1 = '/org/bluez/hci1';

function adapters(...entries: (readonly [number, boolean | null])[]) {
    return new Map(entries.map(([n, powered]) => [`/org/bluez/hci${String(n)}`, powered]));
}

// docs/architecture.md section 10.2.
describe('defaultAdapter', () => {
    it('is null without an adapter', () => {
        expect(defaultAdapter(adapters())).toBeNull();
    });

    it('is the highest numbered adapter', () => {
        expect(defaultAdapter(adapters([1, true], [0, false]))?.path).toBe(HCI1);
    });

    it('compares the numbers as numbers, so hci10 beats hci9', () => {
        expect(defaultAdapter(adapters([10, false], [9, true]))).toEqual({
            path: '/org/bluez/hci10',
            powered: false,
        });
    });

    it('skips a path that is no adapter name', () => {
        const table = new Map([['/org/bluez/other', true]]);
        expect(defaultAdapter(table)).toBeNull();
    });
});

// docs/architecture.md section 10.2.
const OFF: BluetoothProperties = {
    hasAirplaneMode: true,
    hardwareBlocked: false,
    adapters: adapters([0, false]),
};

function state(changed: Partial<BluetoothProperties>) {
    return bluetoothState({ ...OFF, ...changed });
}

describe('bluetoothState', () => {
    it('is off when the default adapter is not powered', () => {
        expect(state({})).toBe('off');
    });

    it('is on when the default adapter is powered', () => {
        expect(state({ adapters: adapters([0, false], [1, true]) })).toBe('on');
    });

    it('takes the state from the default adapter only', () => {
        expect(state({ adapters: adapters([0, true], [1, false]) })).toBe('off');
    });

    it('is off without an adapter', () => {
        expect(state({ adapters: adapters() })).toBe('off');
    });

    it('is blocked when a hardware switch blocks it', () => {
        expect(state({ hardwareBlocked: true, adapters: adapters([0, true]) })).toBe('blocked');
    });

    it('is not listed without an rfkill switch', () => {
        expect(state({ hasAirplaneMode: false })).toBeNull();
    });

    it.each(['hasAirplaneMode', 'hardwareBlocked', 'adapters'] as const)(
        'is not listed when %s is missing or mistyped',
        (property) => {
            expect(state({ [property]: null })).toBeNull();
        },
    );

    it('is not listed when the default adapter has no readable Powered', () => {
        expect(state({ adapters: adapters([0, true], [1, null]) })).toBeNull();
    });
});

// docs/architecture.md section 10.5.
function harness(first: Adapter | null = { path: HCI0, powered: false }) {
    const writes: string[] = [];
    const reports: string[] = [];
    const world = { adapter: first, now: 1000 };
    const replies: (() => void)[] = [];
    const calls: PowerCalls = {
        setBlocked(blocked) {
            writes.push(`blocked ${String(blocked)}`);
            return new Promise((resolve) => replies.push(resolve));
        },
        adapter: () => world.adapter,
        powerOn(path) {
            writes.push(`power ${path}`);
            return Promise.resolve();
        },
        now: () => world.now,
    };
    const power = new PowerSwitch(calls, (message) => reports.push(message));
    // Answers every write of the rfkill block and lets the continuations run.
    const answer = async () => {
        for (const reply of replies.splice(0)) reply();
        // The continuations are a few microtasks deep.
        for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    };
    return { power, writes, reports, world, calls, answer };
}

describe('PowerSwitch', () => {
    it('lifts the block, then powers the adapter that is still off', async () => {
        const { power, writes, answer } = harness();
        power.set(true);
        expect(writes).toEqual(['blocked false']);
        await answer();
        expect(writes).toEqual(['blocked false', `power ${HCI0}`]);
    });

    it('writes no Powered on an adapter the unblock already powered', async () => {
        const { power, writes, world, answer } = harness();
        power.set(true);
        world.adapter = { path: HCI0, powered: true };
        await answer();
        expect(writes).toEqual(['blocked false']);
    });

    it('powers an adapter that appears within the wait', async () => {
        const { power, writes, world, answer } = harness(null);
        power.set(true);
        await answer();
        world.now += SWITCH_LIMIT_MS;
        world.adapter = { path: HCI1, powered: false };
        power.adaptersChanged();
        expect(writes).toEqual(['blocked false', `power ${HCI1}`]);
    });

    it('leaves an adapter that appears after the wait alone', async () => {
        const { power, writes, world, answer } = harness(null);
        power.set(true);
        await answer();
        world.now += SWITCH_LIMIT_MS + 1;
        world.adapter = { path: HCI1, powered: false };
        power.adaptersChanged();
        expect(writes).toEqual(['blocked false']);
    });

    it('powers each adapter once', async () => {
        const { power, writes, answer } = harness();
        power.set(true);
        await answer();
        power.adaptersChanged();
        expect(writes).toEqual(['blocked false', `power ${HCI0}`]);
    });

    it('powers an adapter that came back at the same path', async () => {
        const { power, writes, world, answer } = harness();
        power.set(true);
        await answer();
        world.adapter = null;
        power.adaptersChanged();
        world.adapter = { path: HCI0, powered: false };
        power.adaptersChanged();
        expect(writes).toEqual(['blocked false', `power ${HCI0}`, `power ${HCI0}`]);
    });

    it('writes no Powered when an adapter changes before the block was lifted', () => {
        const { power, writes } = harness();
        power.set(true);
        power.adaptersChanged();
        expect(writes).toEqual(['blocked false']);
    });

    it('sets only the block to turn off', async () => {
        const { power, writes, answer } = harness({ path: HCI0, powered: true });
        power.set(false);
        await answer();
        expect(writes).toEqual(['blocked true']);
    });

    it('lets a turn off win over a turn on that waits for the block', async () => {
        const { power, writes, answer } = harness();
        power.set(true);
        power.set(false);
        await answer();
        expect(writes).toEqual(['blocked false', 'blocked true']);
    });

    it('lets a turn off win over a turn on that waits for an adapter', async () => {
        const { power, writes, world, answer } = harness(null);
        power.set(true);
        await answer();
        power.set(false);
        world.adapter = { path: HCI0, powered: false };
        power.adaptersChanged();
        expect(writes).toEqual(['blocked false', 'blocked true']);
    });

    it('writes nothing after destroy', async () => {
        const { power, writes, answer } = harness();
        power.set(true);
        power.destroy();
        await answer();
        expect(writes).toEqual(['blocked false']);
    });

    it('reports a refused block by its error name and still powers the adapter', async () => {
        const { power, writes, reports, calls, answer } = harness();
        const refused = new Error('invented detail');
        refused.name = 'local.kompas.Error.Set';
        calls.setBlocked = () => Promise.reject(refused);
        power.set(true);
        await answer();
        expect(reports).toEqual(['Set BluetoothAirplaneMode failed: local.kompas.Error.Set']);
        expect(writes).toEqual([`power ${HCI0}`]);
    });

    it('reports a refused Powered by its error name', async () => {
        const { power, reports, calls, answer } = harness();
        const refused = new Error('invented detail');
        refused.name = 'org.bluez.Error.Failed';
        calls.powerOn = () => Promise.reject(refused);
        power.set(true);
        await answer();
        expect(reports).toEqual(['Set Powered failed: org.bluez.Error.Failed']);
    });
});
