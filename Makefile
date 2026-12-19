# Node and npm run only in the build container; node_modules lives in a
# named volume so no package lands in the working tree on the host.
UUID := kompas@sophiedkk.github.io
IMAGE := localhost/kompas-build
VOLUME ?= kompas-node-modules
POT ?= po/$(UUID).pot
RUN := podman run --rm --userns=keep-id -v $(CURDIR):/src:z -v $(VOLUME):/src/node_modules -w /src $(IMAGE)

.PHONY: image deps build check format test pot pack zip install clean

image:
	podman build --quiet --tag $(IMAGE) --file Containerfile . >/dev/null

deps: image
	$(RUN) npm ci --silent

build: deps
	rm -rf dist
	$(RUN) npm run --silent build
	cp metadata.json stylesheet.css dist/
	mkdir -p dist/schemas && cp schemas/*.gschema.xml dist/schemas/

check: deps
	$(RUN) npm run --silent check

format: deps
	$(RUN) npm run --silent format

test:
	fish scripts/test-shell.fish

# pot extracts the template; xgettext 0.24 or later reads TypeScript.
pot:
	xgettext --from-code=UTF-8 --language=TypeScript --keyword=_ --keyword=ngettext:1,2 --keyword=pgettext:1c,2 --add-location=file --sort-by-file --package-name=Kompas --output=$(POT) $(sort $(wildcard src/*.ts src/*/*.ts))

# pack zips an existing dist/ without rebuilding it, for CI's shell test. The tool
# resolves --podir against dist/, so the path is absolute.
pack:
	gnome-extensions pack dist --force --out-dir=. --podir=$(CURDIR)/po --schema=schemas/org.gnome.shell.extensions.kompas.gschema.xml $(foreach f,$(filter-out extension.js prefs.js metadata.json stylesheet.css schemas,$(notdir $(wildcard dist/*))),--extra-source=$(f))

zip: build pack

install: zip
	gnome-extensions install --force $(UUID).shell-extension.zip

clean:
	rm -rf dist $(UUID).shell-extension.zip
