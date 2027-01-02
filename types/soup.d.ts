// The two calls Kompas makes of libsoup, as the Soup 3.0 typelib of libsoup 3.8.2 exposes it.
// TODO(#26): drop this file once @girs types Soup as a dependency of gnome-shell.
declare module 'gi://Soup?version=3.0' {
    namespace Soup {
        /** Throws for a host without a domain under a public suffix (soup-tld.c). */
        function tld_get_base_domain(hostname: string): string;
        function tld_domain_is_public_suffix(domain: string): boolean;
    }

    export default Soup;
}
