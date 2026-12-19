# Node and npm run only in the build container; node_modules lives in a
# named volume so no package lands in the working tree on the host.
UUID := kompas@sophiedkk.github.io
IMAGE := localhost/kompas-build
VOLUME ?= kompas-node-modules
RUN := podman run --rm --userns=keep-id -v $(CURDIR):/src:z -v $(VOLUME):/src/node_modules -w /src $(IMAGE)

.PHONY: image deps build check format test pack zip install clean

image:
	podman build --quiet --tag $(IMAGE) --file Containerfile . >/dev/null

# NOTE: #96: the registry resets a download now and then (ECONNRESET, "network aborted"),
# mostly when installs run at once, so a failed install prints its error and runs once more.
NPM_CI := $(RUN) npm ci --loglevel=error --no-progress

deps: image
	$(NPM_CI) || { echo "npm ci failed; trying once more" >&2; $(NPM_CI); }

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

# pack zips an existing dist/ without rebuilding it, for CI's shell test.
pack:
	gnome-extensions pack dist --force --out-dir=. --schema=schemas/org.gnome.shell.extensions.kompas.gschema.xml $(foreach f,$(filter-out extension.js prefs.js metadata.json stylesheet.css schemas,$(notdir $(wildcard dist/*))),--extra-source=$(f))

zip: build pack

install: zip
	gnome-extensions install --force $(UUID).shell-extension.zip

clean:
	rm -rf dist $(UUID).shell-extension.zip
