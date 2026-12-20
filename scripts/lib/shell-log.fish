# Reads a GNOME Shell log for the headless harness (docs/architecture.md section 13.2).
# Sourced by scripts/test-shell.fish and scripts/checks/shell-log.fish.

# Succeeds when the log holds a JavaScript error or a GJS critical from an extension
# named kompas*. GJS writes the message on the `JS ERROR` or `Gjs-CRITICAL` line and the
# stack, with each file's URI, on the lines after it, so a stack line can be the only one
# that names Kompas. A critical from the shell's own files does not count.
function kompas_js_error --argument-names log
    set -l in_stack 0
    while read -l line
        if string match --quiet --regex -- 'JS ERROR|Gjs-CRITICAL' $line
            string match --quiet --regex -- 'JS ERROR.*kompas' $line; and return 0
            set in_stack 1
        else if test $in_stack -eq 1; and string match --quiet --regex -- '^\S*@\S+:\d+:\d+$|^== Stack trace|^#\d+\s' $line
            string match --quiet --regex -- '/extensions/kompas[^/]*/' $line; and return 0
        else
            set in_stack 0
        end
        string match --quiet --regex -- 'Extension kompas[^:]*: ' $line; and return 0
    end <$log
    return 1
end

# Succeeds when GJS logs a critical after the test extension's DONE line, while the shell
# exits. Such a critical names no Kompas file even when Kompas causes it, so any one counts:
# the harness loads only Kompas and its test and fixture extensions.
function shutdown_critical --argument-names log
    set -l done 0
    while read -l line
        if string match --quiet --regex -- 'KOMPAS-TEST DONE' $line
            set done 1
        else if test $done -eq 1; and string match --quiet --regex -- 'Gjs-CRITICAL' $line
            return 0
        end
    end <$log
    return 1
end
