// A script's line of output as a notification from Kompas (docs/architecture.md section
// 10.15).

import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { SCRIPT_ICON } from './script-messages.js';

// NOTE: docs/architecture.md section 10.15: the getters of the abstract NotificationPolicy
// (js/ui/messageTray.js, tag 51.2) answer true for showBanners, also in Do Not Disturb,
// which only the GSettings policies read.
const registerPolicy = () =>
    GObject.registerClass(class KompasScriptPolicy extends MessageTray.NotificationPolicy {});
// Registered with the first notification: docs/architecture.md section 4.7.
let ScriptPolicy: ReturnType<typeof registerPolicy> | null = null;

/** The one notification source of scripts, made when the first line shows. */
export class ScriptNotifications {
    #source: MessageTray.Source | null = null;

    /** Shows `body` under the script's `title`; the shell escapes markup in both. */
    show(title: string, body: string): void {
        const source = this.#liveSource() ?? this.#addSource();
        // NOTE: js/ui/messageTray.js (tag 51.2): _updateState shows a forFeedback banner over a
        // full screen window, and _hideNotificationCompleted destroys a transient one.
        source.addNotification(
            new MessageTray.Notification({
                source,
                title,
                body,
                useBodyMarkup: false,
                forFeedback: true,
                isTransient: true,
            }),
        );
    }

    destroy(): void {
        this.#liveSource()?.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
        this.#source = null;
    }

    // NOTE: a source destroys itself with its last notification, and the tray then drops it
    // (Source and MessageTray._removeSource in js/ui/messageTray.js, tag 51.2).
    #liveSource(): MessageTray.Source | null {
        const source = this.#source;
        return source !== null && Main.messageTray.contains(source) ? source : null;
    }

    #addSource(): MessageTray.Source {
        ScriptPolicy ??= registerPolicy();
        const source = new MessageTray.Source({
            title: 'Kompas',
            iconName: SCRIPT_ICON,
            policy: new ScriptPolicy(),
        });
        Main.messageTray.add(source);
        this.#source = source;
        return source;
    }
}
