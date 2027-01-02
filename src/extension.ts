import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type Gio from 'gi://Gio';

import { aliasHost, prefsAsk } from './aliases.js';
import { ClashLog } from './clash-log.js';
import { ClipboardKeeper } from './clipboard-keeper.js';
import { EmptyStateList } from './empty-state-list.js';
import { AirplaneMode } from './commands/airplane-mode.js';
import { Bluetooth } from './commands/bluetooth.js';
import { Caffeine } from './commands/caffeine.js';
import { clipboardCommands } from './commands/clipboard.js';
import type { CommandModule } from './commands/command.js';
import { DarkStyle } from './commands/dark-style.js';
import { DoNotDisturb } from './commands/do-not-disturb.js';
import { NightLight } from './commands/night-light.js';
import { powerCommands } from './commands/power.js';
import { Preferences } from './commands/preferences.js';
import { TakeScreenshot } from './commands/screenshot.js';
import { Wifi } from './commands/wifi.js';
import { GioHistoryFile } from './history-file.js';
import { type HotkeyParts, Hotkeys } from './hotkeys.js';
import { HistoryStore } from './lib/history.js';
import { error, warn } from './lib/log.js';
import { LIST_ROWS_KEY, POPUP_WIDTH_KEY, PREFS_REQUEST_KEY, TOGGLE_KEY } from './lib/settings.js';
import { popupSize } from './lib/size.js';
import { SwitchReports } from './lib/switch-report.js';
import { UndoList } from './lib/undo.js';
import { showOsd } from './osd.js';
import { PasteBack } from './paste-back.js';
import { PreferencesWindow, writeRequest } from './preferences-window.js';
import { Popup } from './popup.js';
import { Rfkill } from './rfkill.js';
import { ScriptRunner } from './script-runner.js';
import { AnswerSource } from './sources/answer.js';
import { AppSource } from './sources/apps.js';
import { clipboardView } from './sources/clipboard.js';
import { CombinedSource } from './sources/combined.js';
import { CommandSource } from './sources/commands.js';
import { ProviderSource } from './sources/providers.js';
import { QuickLinkSource } from './sources/quick-links.js';
import { type AskingScript, scriptTextView } from './sources/script-text.js';
import { ScriptSource } from './sources/scripts.js';
import { SnippetSource } from './sources/snippets.js';
import { TypedSource } from './sources/typed.js';
import { type OwnView, ViewSwitch } from './sources/views.js';
import { WebSearchSource } from './sources/web-search.js';
import { WindowSource } from './sources/windows.js';
import { glibWaitHost } from './wait-host.js';
import { releaseSettings } from './release-settings.js';
import { Welcome } from './welcome.js';

export default class KompasExtension extends Extension {
    #popup: Popup | null = null;
    #preferences: PreferencesWindow | null = null;
    #clipboardView: OwnView | null = null;
    readonly #undo = new UndoList(error);
    // NOTE: docs/architecture.md section 10.11: the history outlives disable(), so it survives a
    // screen lock. It holds no GObject until enable().
    readonly #clipboard = new ClipboardKeeper(this.uuid);

    /** Test hook: the headless harness reads it through `Main.extensionManager.lookup(uuid).stateObj.popup`. */
    get popup(): Popup | null {
        return this.#popup;
    }

    /** Test hook, as `popup` is. */
    get clipboard(): ClipboardKeeper {
        return this.#clipboard;
    }

    /** Opens the popup in the clipboard view; the headless harness calls it too. */
    openClipboard(): void {
        if (this.#clipboardView !== null) this.#popup?.openView(this.#clipboardView);
    }

    override enable(): void {
        // NOTE: _callExtensionEnable in js/ui/extensionSystem.js (tag 51.2) never calls
        // disable() after enable() throws, so enable() releases its own partial work.
        try {
            this.#enableSteps();
        } catch (thrown) {
            this.#undo.runAll();
            throw thrown;
        }
    }

    #enableSteps(): void {
        const undo = this.#undo;
        this.#addPreferences();
        const apps = new AppSource();
        undo.add('apps', () => {
            apps.destroy();
        });
        const settings = this.#openSettings();
        this.#addClipboard(settings);
        const commands = this.#addCommands(settings);
        const providers = new ProviderSource();
        undo.add('providers', () => {
            providers.destroy();
        });
        const answer = new AnswerSource();
        undo.add('answer', () => {
            answer.destroy();
        });
        const { history, hadFile } = this.#openHistory();
        const paster = new PasteBack();
        undo.add('paste back', () => {
            paster.destroy();
        });
        const windows = new WindowSource();
        const web = new WebSearchSource(settings);
        undo.add('web search', () => {
            web.destroy();
        });
        const links = new QuickLinkSource(settings);
        undo.add('quick links', () => {
            links.destroy();
        });
        const snippets = new SnippetSource(settings);
        const scripts = this.#addScripts(settings);
        const typed = this.#addTypedSource();
        const emptyState = this.#addEmptyState(settings, history);
        // NOTE: docs/architecture.md section 10.9: on a tie apps win, then commands, quick links, snippets.
        const engine = new CombinedSource({
            sources: [
                apps,
                commands,
                links,
                snippets,
                scripts,
                windows,
                answer,
                typed,
                providers,
                web,
            ],
            picks: history,
            emptyState: () => emptyState.list(),
            aliases: aliasHost(settings, () => {
                this.#showPreferences();
            }),
        });
        this.#addPopup(new ViewSwitch(engine), paster, settings);
        this.#addHotkeys({ settings, engine, paster });
        const bound = this.#addShortcut(settings);
        this.#addWelcome(settings, bound, hadFile);
    }

    // Added last, so it goes first, before the popup it opens and the clash log it reads.
    #addWelcome(settings: Gio.Settings, bound: boolean, hadFile: Promise<boolean>): void {
        const clashes = new ClashLog(settings, this.uuid);
        this.#undo.add('clash log', () => {
            clashes.destroy();
        });
        const welcome = new Welcome(
            {
                settings,
                bound,
                shared: () => clashes.shared(TOGGLE_KEY),
                open: () => {
                    this.#popup?.open();
                },
                preferences: () => {
                    this.#showPlainPreferences(settings);
                },
            },
            hadFile,
        );
        this.#undo.add('welcome', () => {
            welcome.destroy();
        });
    }

    #addPopup(views: ViewSwitch, paster: PasteBack, settings: Gio.Settings): void {
        const popup = new Popup(views, paster, {
            size: () =>
                popupSize(settings.get_uint(POPUP_WIDTH_KEY), settings.get_uint(LIST_ROWS_KEY)),
            preferences: (keys) => {
                if (keys) {
                    writeRequest(settings, 'keys', { id: '', name: '' });
                    this.#showPreferences();
                } else this.#showPlainPreferences(settings);
            },
        });
        this.#popup = popup;
        this.#undo.add('popup', () => {
            this.#popup = null;
            popup.destroy();
        });
    }

    // Added early, so it goes after the popup and the commands that read the history.
    #addClipboard(settings: Gio.Settings): void {
        this.#undo.add('clipboard', () => {
            this.#clipboard.disable();
        });
        this.#clipboard.enable(settings);
    }

    #addCommands(settings: Gio.Settings): CommandSource {
        const reports = new SwitchReports<CommandModule>(
            glibWaitHost('command OSD'),
            (module, text) => {
                if (module.icon !== null) showOsd(module.icon, text);
            },
        );
        const preferences = new Preferences(() => {
            this.#showPlainPreferences(settings);
        });
        // NOTE: docs/architecture.md section 10.5: registered before the commands that share
        // it, so it goes after them.
        const rfkill = new Rfkill();
        this.#undo.add('rfkill', () => {
            rfkill.destroy();
        });
        this.#clipboardView = clipboardView({ settings, history: this.#clipboard.history });
        this.#undo.add('clipboard view', () => {
            this.#clipboardView = null;
        });
        const commands = new CommandSource(
            [
                new DarkStyle(),
                new DoNotDisturb(),
                new NightLight(),
                new TakeScreenshot(),
                new Caffeine(this.uuid),
                new Wifi(),
                new Bluetooth(rfkill),
                new AirplaneMode(rfkill),
                preferences,
                ...powerCommands(),
                ...clipboardCommands(settings, this.#clipboard, () => {
                    this.openClipboard();
                }),
            ],
            (module, action) => {
                reports.follow(module, action);
            },
        );
        this.#undo.add('commands', () => {
            commands.destroy();
        });
        // Added last, so it goes first and no wait reads a destroyed module.
        this.#undo.add('command OSD', () => {
            reports.destroy();
        });
        return commands;
    }

    #addTypedSource(): TypedSource {
        const typed = new TypedSource();
        this.#undo.add('typed address', () => {
            typed.destroy();
        });
        return typed;
    }

    // NOTE: docs/architecture.md section 4.2: destroying cancels a read of the folder, and
    // stops the services whose output Kompas waits for.
    #addScripts(settings: Gio.Settings): ScriptSource {
        const askText = (script: AskingScript): boolean => {
            const view = scriptTextView(script, (text) => {
                runner.run(script.fileName, text);
            });
            return this.#popup?.openView(view) ?? false;
        };
        // NOTE: docs/architecture.md section 10.13: the run asks after it read the file, and by
        // then you may type in the popup, which the view would empty.
        const runner: ScriptRunner = new ScriptRunner(settings, (script) => {
            if (this.#popup?.holdsText === true) return 'typing';
            return askText(script) ? 'opened' : 'failed';
        });
        this.#undo.add('script runs', () => {
            runner.destroy();
        });
        const ask = prefsAsk(settings, () => {
            this.#showPreferences();
        });
        const scripts = new ScriptSource(settings, {
            run: (fileName) => {
                runner.run(fileName, null);
            },
            askText,
            askApproval: (item) => {
                ask('script', item);
            },
        });
        this.#undo.add('scripts', () => {
            scripts.destroy();
        });
        return scripts;
    }

    // Opened early, so they go after everything that reads them.
    #openSettings(): Gio.Settings {
        const settings = this.getSettings();
        this.#undo.add('settings', () => {
            releaseSettings(settings);
        });
        return settings;
    }

    #addEmptyState(settings: Gio.Settings, history: HistoryStore): EmptyStateList {
        const emptyState = new EmptyStateList(settings, history);
        this.#undo.add('empty state', () => {
            emptyState.destroy();
        });
        return emptyState;
    }

    #openHistory(): { history: HistoryStore; hadFile: Promise<boolean> } {
        const history = new HistoryStore(new GioHistoryFile(), { warn, error });
        // NOTE: docs/architecture.md section 8.2: closing cancels a pending write, which
        // leaves the old file in place.
        this.#undo.add('pick history', () => {
            history.close();
        });
        // load() handles its own failures; this catch only keeps the promise handled.
        const hadFile = history.load().catch(() => {
            error('pick history: loading failed');
            return true;
        });
        return { history, hadFile };
    }

    #addPreferences(): void {
        const preferences = new PreferencesWindow(this.uuid, this.metadata.name);
        this.#preferences = preferences;
        this.#undo.add('preferences window', () => {
            this.#preferences = null;
            preferences.destroy();
        });
    }

    // NOTE: docs/architecture.md section 10.10: a request from a call that opened no window
    // would else open its dialog now.
    #showPlainPreferences(settings: Gio.Settings): void {
        settings.reset(PREFS_REQUEST_KEY);
        this.#showPreferences();
    }

    #showPreferences(): void {
        this.#preferences?.show();
    }

    #addHotkeys(parts: HotkeyParts): void {
        const hotkeys = new Hotkeys(parts);
        this.#undo.add('hotkeys', () => {
            hotkeys.destroy();
        });
    }

    /** Returns false when Mutter refused the binding. */
    #addShortcut(settings: Gio.Settings): boolean {
        // NOTE: docs/architecture.md section 5.4: POPUP in the modes lets the shortcut
        // close the open popup (js/ui/windowManager.js, tag 51.2).
        const action = Main.wm.addKeybinding(
            TOGGLE_KEY,
            settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => {
                this.#popup?.toggle();
            },
        );
        // NOTE: addKeybinding returns the guint of meta_display_add_keybinding
        // (src/core/keybindings.c, Mutter 51.2), typed as a plain number.
        const none: number = Meta.KeyBindingAction.NONE;
        // A name Kompas failed to register belongs to someone else, so it stays.
        if (action === none) {
            warn(`${TOGGLE_KEY} is already registered; running without a shortcut`);
            return false;
        }
        this.#undo.add('shortcut', () => {
            Main.wm.removeKeybinding(TOGGLE_KEY);
        });
        return true;
    }

    override disable(): void {
        this.#undo.runAll();
    }
}
