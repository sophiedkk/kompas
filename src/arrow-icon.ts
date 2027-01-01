import Clutter from 'gi://Clutter';

// NOTE: choose_icon in src/st/st-icon-theme.c (GNOME Shell 51.2) draws an icon's right to left
// form in a session with that direction, whatever the actor's own direction is. An actor set
// apart from the session gets the plain form, so it takes the opposite arrow's name.
/**
 * The icon of an arrow that points back or forward for a reader in `direction`
 * (docs/architecture.md sections 5.11 and 7.1).
 */
export function arrowIcon(way: 'back' | 'forward', direction: Clutter.TextDirection): string {
    const mirrored = direction !== Clutter.get_default_text_direction();
    return (way === 'back') === mirrored ? 'go-next-symbolic' : 'go-previous-symbolic';
}
