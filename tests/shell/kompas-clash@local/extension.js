// Fixture for the headless shell harness (docs/architecture.md section 13.2): it only
// carries a settings schema, so enable() and disable() have nothing to do.
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

export default class KompasFixtureExtension extends Extension {
    enable() {}

    disable() {}
}
