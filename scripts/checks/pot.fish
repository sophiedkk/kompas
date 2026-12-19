#!/usr/bin/env fish
# Fails when po/ lags behind the sources: the template differs from a fresh extraction,
# or a catalogue does not compile or misses a message of the template.
set -l root (path resolve (status dirname)/../..)
set -l pot $root/po/kompas@sophiedkk.github.io.pot
set -l fresh (mktemp --suffix=.pot)
function cleanup --on-event fish_exit --inherit-variable fresh
    rm -f $fresh
end

make --silent -C $root pot POT=$fresh 2>/dev/null; or begin
    echo "xgettext failed; it needs gettext 0.24 or later for TypeScript" >&2
    exit 1
end
if not diff (string match --invert --regex -- '^"POT-Creation-Date' <$pot | psub) \
        (string match --invert --regex -- '^"POT-Creation-Date' <$fresh | psub) >/dev/null
    echo "po/kompas@sophiedkk.github.io.pot is stale: run make pot" >&2
    exit 1
end
set -l failed 0
for po in $root/po/*.po
    if not msgfmt --check --output-file=/dev/null $po
        echo "$po does not compile" >&2
        set failed 1
    end
    if not msgcmp $po $pot 2>/dev/null
        echo "$po misses messages of the template: run msgmerge" >&2
        set failed 1
    end
end
exit $failed
