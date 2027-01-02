# Node and npm run only in the build container; node_modules lives in a
# named volume so no package lands in the working tree on the host.
UUID := kompas@sophiedkk.github.io
IMAGE := localhost/kompas-build
VOLUME ?= kompas-node-modules
POT ?= po/$(UUID).pot
# NOTE: docs/architecture.md section 12.4: a package may be hostile, so each run sees no more
# of the checkout than it needs, and only the install has a network. Our own design.
# A user the image does not know has /src as home, which these runs can't write to.
PODMAN := podman run --rm --userns=keep-id -e HOME=/tmp -w /src -v $(VOLUME):/src/node_modules
INSTALL := $(PODMAN) -v $(CURDIR)/package.json:/src/package.json:ro,z -v $(CURDIR)/package-lock.json:/src/package-lock.json:ro,z
READ := $(PODMAN) --network=none -v $(CURDIR):/src:ro,z
WRITE := $(PODMAN) --network=none -v $(CURDIR):/src:z -v $(CURDIR)/.git:/src/.git:ro

.PHONY: image deps build check format test pot pack zip install run clean

image:
	podman build --quiet --tag $(IMAGE) --file Containerfile . >/dev/null

# NOTE: #96: the registry resets a download now and then (ECONNRESET, "network aborted"),
# mostly when installs run at once, so a failed install prints its error and runs once more.
NPM_CI := npm ci --loglevel=error --no-progress

# The stamp lives in the node_modules volume and holds the hash of package-lock.json and the
# Node version of the image. It is written only after npm ci succeeds and removed before
# one starts, so an interrupted install never counts as done, and a volume shared by two
# worktrees reinstalls whenever their lockfiles differ.
# NOTE: npm's own record of the installed tree is the hidden lockfile node_modules/.package-lock.json
# (https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json#hidden-lockfiles).
DEPS_STAMP := node_modules/.kompas-deps-stamp
DEPS_SCRIPT := want="$$(sha256sum package-lock.json | cut -d" " -f1) $$(node --version)"; \
	if [ "$$(cat $(DEPS_STAMP) 2>/dev/null)" = "$$want" ]; then echo "deps: package-lock.json unchanged, skipping npm ci"; exit 0; fi; \
	rm -f $(DEPS_STAMP); \
	$(NPM_CI) || { echo "npm ci failed; trying once more" >&2; $(NPM_CI); } || exit 1; \
	echo "$$want" > $(DEPS_STAMP)

deps: image
	mkdir -p node_modules dist
	$(INSTALL) $(IMAGE) sh -c '$(DEPS_SCRIPT)'

# The plain files are copied before a package runs, so it can't place a link for cp to follow.
build: deps
	rm -rf dist
	mkdir -p dist/schemas
	cp metadata.json stylesheet.css dist/
	cp schemas/*.gschema.xml dist/schemas/
	$(READ) -v $(CURDIR)/dist:/src/dist:z $(IMAGE) npm run --silent build

check: deps
	$(READ) $(IMAGE) npm run --silent check

format: deps
	$(WRITE) $(IMAGE) npm run --silent format

test:
	fish scripts/test-shell.fish
	fish scripts/test-shell.fish --no-build --rtl
	fish scripts/test-shell.fish --no-build --monitors

# pot extracts the template; xgettext 0.24 or later reads TypeScript.
pot:
	xgettext --from-code=UTF-8 --language=TypeScript --keyword=_ --keyword=ngettext:1,2 --keyword=pgettext:1c,2 --add-location=file --sort-by-file --package-name=Kompas --output=$(POT) $(sort $(wildcard src/*.ts src/*/*.ts))

# pack zips an existing dist/ without rebuilding it, for CI's shell test. The tool
# resolves --podir against dist/, so the path is absolute.
pack:
	fish scripts/check-dist.fish dist
	gnome-extensions pack dist --force --out-dir=. --podir=$(CURDIR)/po --schema=schemas/org.gnome.shell.extensions.kompas.gschema.xml $(foreach f,$(filter-out extension.js prefs.js metadata.json stylesheet.css schemas,$(notdir $(wildcard dist/*))),--extra-source=$(f))

zip: build pack

install: zip
	gnome-extensions install --force $(UUID).shell-extension.zip

# run opens the installed build in a second GNOME Shell, in a window. RUN_ARGS passes the
# script's options, for example RUN_ARGS=--rtl or RUN_ARGS="--language nl".
run: install
	fish scripts/run-devkit.fish $(RUN_ARGS)

clean:
	rm -rf dist $(UUID).shell-extension.zip
