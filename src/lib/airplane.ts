import type { CommandState } from './actions.js';

/**
 * The properties of `org.gnome.SettingsDaemon.Rfkill` that decide the airplane mode command;
 * null for one that is missing or has another type.
 */
export interface AirplaneProperties {
    readonly hasAirplaneMode: boolean | null;
    readonly shouldShow: boolean | null;
    readonly airplaneMode: boolean | null;
    readonly hardwareBlocked: boolean | null;
}

/**
 * The state of the airplane mode command (docs/architecture.md section 10.2), or null when it
 * is not to be listed. A hardware switch forces airplane mode on, and `blocked` goes first.
 */
export function airplaneState(properties: AirplaneProperties): CommandState | null {
    const { hasAirplaneMode, shouldShow, airplaneMode, hardwareBlocked } = properties;
    if (hasAirplaneMode !== true || shouldShow !== true) return null;
    if (airplaneMode === null || hardwareBlocked === null) return null;
    if (hardwareBlocked) return 'blocked';
    return airplaneMode ? 'on' : 'off';
}
