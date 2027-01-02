// @girs/gnome-shell has no types for js/ui/screenshot.js.
// TODO(#26): report the missing declarations upstream and drop this once they are there.
declare module 'resource:///org/gnome/shell/ui/screenshot.js' {
    // NOTE: js/ui/screenshot.js at GNOME Shell 51.2: opens Main.screenshotUI and logs a failure.
    export function showScreenshotUI(): void;
}
