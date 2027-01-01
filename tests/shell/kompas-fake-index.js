// Invented file index for the headless shell harness (docs/architecture.md section 6.5): an
// in-memory Tsparql connection behind a D-Bus endpoint that owns LocalSearch's bus name. It
// runs in a process of its own, so a check can stop or kill it without stopping the shell.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Tsparql from 'gi://Tsparql?version=3.0';

const HOME = GLib.get_home_dir();
const ROOT = '<urn:invented:root>';

function uri(...parts) {
    return GLib.filename_to_uri(GLib.build_filenamev([HOME, 'kompas-index', ...parts]), null);
}

// Name, URL, last change and whether the entry is a folder. The third one's URL holds a byte
// that is not UTF-8, and the folder's time is the 1970-01-01 the index stores for none.
// NOTE: STRSTARTS in tinysparql 3.12.0 is false for a U+FFFD right after the prefix, so the
// third name keeps a word between them.
const FILES = [
    ['Kompasindex Résumé Notes.txt', uri('Documents', 'Kompasindex Résumé Notes.txt'), '2020-01-02T03:04:05Z', false],
    ['Old kompasindex resume.txt', uri('Old kompasindex resume.txt'), '2021-06-07T08:09:10Z', false],
    ['kompasindex bytes \uFFFD.txt', `${uri()}/kompasindex%FF.txt`, '2019-03-04T05:06:07Z', false],
    ['kompasindex folder', uri('kompasindex folder'), '1970-01-01T00:00:00Z', true],
    ['kompasstar*literal.txt', uri('kompasstar*literal.txt'), '2020-01-02T03:04:05Z', false],
    ['kompasstarXliteral.txt', uri('kompasstarXliteral.txt'), '2020-01-02T03:04:05Z', false],
    // More than a card lists; the newest is 7, so the five listed are 7 to 3.
    ...Array.from({ length: 7 }, (_, index) => {
        const name = `kompascrowd ${index + 1}.txt`;
        return [name, uri(name), `2020-01-0${index + 1}T00:00:00Z`, false];
    }),
];

const connection = Tsparql.SparqlConnection.new(Tsparql.SparqlConnectionFlags.NONE, null, Tsparql.sparql_get_ontology_nepomuk(), null);

const rows = FILES.map(([name, url, modified, folder]) => {
    const literal = (value) => JSON.stringify(value);
    return `<${url}> a nfo:FileDataObject ; nie:url ${literal(url)} ; nfo:fileName ${literal(name)} ;
        nfo:fileLastModified ${literal(modified)} ; nie:dataSource ${ROOT} ; nie:interpretedAs <${url}#content> .
        <${url}#content> a ${folder ? 'nfo:Folder' : 'nie:InformationElement'} .`;
});
connection.update(`INSERT DATA { GRAPH tracker:FileSystem {
    ${ROOT} a tracker:IndexedFolder ; tracker:available true .
    ${rows.join('\n')} } }`, null);

// Kept for the life of the process.
globalThis.endpoint = Tsparql.EndpointDBus.new(connection, Gio.DBus.session, null, null);
Gio.bus_own_name_on_connection(Gio.DBus.session, 'org.freedesktop.LocalSearch3', Gio.BusNameOwnerFlags.NONE, null, null);
new GLib.MainLoop(null, false).run();
