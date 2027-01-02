// The content types Enter does not open (docs/architecture.md section 10.16): the default app
// for one of them can run or install what the file holds. The names and aliases are those of
// the shared MIME database (https://specifications.freedesktop.org/shared-mime-info-spec/).
// NOTE: the database makes JSON a subclass of application/x-executable, so a list of names
// decides, not the subclasses. No specification governs which types are on it: our own design.

/** Programs of Linux, Windows and Java, and scripts. */
const PROGRAMS = `
    application/x-executable application/x-sharedlib application/vnd.appimage
    application/x-iso9660-appimage
    application/vnd.microsoft.portable-executable application/x-msdownload
    application/x-ms-dos-executable application/x-dosexec application/x-lx-executable
    application/x-ms-ne-executable application/x-msi application/microsoftpatch
    application/x-ms-shortcut application/x-win-lnk application/x-bat application/bat
    application/x-msdos-program text/x-msdos-batch application/x-mswinurl
    application/x-powershell application/hta text/vbscript text/vbs text/vbscript.encode text/jscript.encode
    text/scriptlet text/x-ms-regedit
    application/x-java application/java application/java-byte-code application/java-vm
    application/x-java-class application/x-java-vm application/x-java-jnlp-file
    text/x-shellscript application/x-shellscript text/x-sh text/x-python text/x-python2
    text/x-python3 application/x-perl text/x-perl application/x-ruby text/x-ruby text/x-lua
    application/x-fishscript text/x-fish application/x-nuscript text/x-nushell text/x-csh
    application/x-csh text/x-awk text/x-gawk text/x-nawk text/x-sed
`;

/** Libraries of Java classes. */
const JAVA_LIBRARIES = `
    application/java-archive application/x-jar application/x-java-archive
`;

/** Disk images. */
const DISK_IMAGES = `
    application/vnd.efi.iso application/x-cd-image application/x-iso9660-image
    application/vnd.efi.img application/x-raw-disk-image
    application/x-raw-disk-image-xz-compressed application/x-compressed-iso
    application/x-discjuggler-cd-image application/x-apple-diskimage application/x-qemu-disk
    application/x-qed-disk application/x-vdi-disk application/x-virtualbox-vdi
    application/x-vhd-disk application/x-virtualbox-vhd application/x-vhdx-disk
    application/x-virtualbox-vhdx application/x-vmdk-disk application/x-virtualbox-vmdk
    application/x-raw-floppy-disk-image application/x-fd-file application/vnd.squashfs
    application/x-ms-wim application/ovf application/x-virtualbox-ova
    application/x.systemd-confext application/x.systemd-home application/x.systemd-sysext
`;

/** Packages and what installs one. */
const PACKAGES = `
    application/vnd.debian.binary-package application/x-deb application/x-debian-package
    application/x-rpm application/x-redhat-package-manager application/x-source-rpm
    application/vnd.flatpak application/vnd.xdgapp application/vnd.flatpak.ref
    application/vnd.flatpak.repo application/vnd.snap application/x-xpinstall
    application/vnd.android.package-archive application/vnd.android.app-bundle
    application/x-alpine-package-keeper-package application/appx application/appxbundle
    application/msix application/msixbundle application/appinstaller application/x-xar
    application/vnd.ms-cab-compressed zz-application/zz-winassoc-cab
    application/vnd.symbian.install x-epoc/x-sisx-app application/x-ksysv-package
`;

/** Desktop files, and the theme files the database counts as one. */
const DESKTOP_FILES = `
    application/x-desktop application/x-gnome-app-info application/x-theme
`;

/** Every listed type, once. */
export const PROGRAM_TYPES: ReadonlySet<string> = new Set(
    [PROGRAMS, JAVA_LIBRARIES, DISK_IMAGES, PACKAGES, DESKTOP_FILES].flatMap((types) =>
        types.trim().split(/\s+/),
    ),
);

/** What the check of a path found out about it. */
export interface PathKind {
    readonly folder: boolean;
    /** Null when the type is unknown. */
    readonly contentType: string | null;
    /** True when an app is set to open the type. */
    readonly hasDefaultApp: boolean;
}

/**
 * True when Enter runs Show in Files and Open stands second: a file of a listed type, and one
 * without a default app (section 10.16). A folder always opens.
 */
export function showsInFiles({ folder, contentType, hasDefaultApp }: PathKind): boolean {
    if (folder) return false;
    return contentType === null || !hasDefaultApp || PROGRAM_TYPES.has(contentType);
}
