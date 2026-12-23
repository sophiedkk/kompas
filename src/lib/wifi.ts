import type { CommandState } from './actions.js';

// NOTE: NMRadioFlags in src/libnm-core-public/nm-dbus-interface.h (NetworkManager tag 1.58.1):
// NM_RADIO_FLAG_WLAN_AVAILABLE (0x1) means a Wi-Fi device or rfkill switch is detected.
const WLAN_AVAILABLE = 0x1;

/**
 * The properties of `org.freedesktop.NetworkManager` that decide the Wi-Fi command; null for
 * one that is missing or has another type.
 */
export interface WifiProperties {
    readonly networkingEnabled: boolean | null;
    readonly radioFlags: number | null;
    readonly wirelessEnabled: boolean | null;
    readonly hardwareEnabled: boolean | null;
}

/**
 * The state of the Wi-Fi command (docs/architecture.md section 10.2), or null when it is not
 * to be listed. A hardware block goes before on and off. A missing property unlists it.
 */
export function wifiState(properties: WifiProperties): CommandState | null {
    const { networkingEnabled, radioFlags, wirelessEnabled, hardwareEnabled } = properties;
    if (networkingEnabled !== true || radioFlags === null) return null;
    if ((radioFlags & WLAN_AVAILABLE) === 0) return null;
    if (wirelessEnabled === null || hardwareEnabled === null) return null;
    if (!hardwareEnabled) return 'blocked';
    return wirelessEnabled ? 'on' : 'off';
}
