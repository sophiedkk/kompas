import St from 'gi://St';

// NOTE: docs/architecture.md section 10.11: this is the one module that writes the clipboard.
export function setClipboard(text: string): void {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
}
