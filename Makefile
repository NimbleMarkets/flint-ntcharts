JAVY ?= bin/javy
JAVY_VERSION ?= v9.1.0

UNAME_S := $(shell uname -s)
UNAME_M := $(shell uname -m)
ifeq ($(UNAME_S),Darwin)
  ifeq ($(UNAME_M),arm64)
    JAVY_ASSET := javy-arm-macos-$(JAVY_VERSION).gz
    ifeq ($(JAVY_VERSION),v9.1.0)
      JAVY_SHA256 ?= 99e9ec6a8e8c98e119d137c08a921d2443d3b873c675a5571e1800f4451e6294
      DEFAULT_JAVY_BIN_SHA256 := 079e8e3c93a534c407686ce9921b91c3943a534b53d6a9e3b10080239f4cd987
    endif
  else
    JAVY_ASSET := javy-x86_64-macos-$(JAVY_VERSION).gz
    ifeq ($(JAVY_VERSION),v9.1.0)
      JAVY_SHA256 ?= 6eed2927575dc2b3fb5a1563eee1ce0874e6da91c9cec39a728c9377a8cc7b5a
      DEFAULT_JAVY_BIN_SHA256 := 0161167d576a700a0605bd8b53a74612e8efaf1c0de87e6762867e14003fb6ff
    endif
  endif
else
  ifeq ($(UNAME_M),aarch64)
    JAVY_ASSET := javy-arm-linux-$(JAVY_VERSION).gz
    ifeq ($(JAVY_VERSION),v9.1.0)
      JAVY_SHA256 ?= 826962f0e82354cf97d6e928ea36777872bbae76c626e326948e0367c4b55cb5
      DEFAULT_JAVY_BIN_SHA256 := f1d4c3af35a7ac5e63a46a2b9205c35b7c50c88523e024a98bc243d8628d528b
    endif
  else
    JAVY_ASSET := javy-x86_64-linux-$(JAVY_VERSION).gz
    ifeq ($(JAVY_VERSION),v9.1.0)
      JAVY_SHA256 ?= a68b122d48eb3dfc1b801d4e14c39271fde3638243d3272d206e376ac9189e39
      DEFAULT_JAVY_BIN_SHA256 := f6f12dc42ffcaa1c19244b1a332893d636d0d56d26e02089d94dc296b22fa719
    endif
  endif
endif

ifeq ($(JAVY),bin/javy)
  JAVY_BIN_SHA256 ?= $(DEFAULT_JAVY_BIN_SHA256)
endif

# NOTE: uses `shasum -a 256` (macOS/BSD + most Linux distros ship this via
# perl-Digest-SHA). If `shasum` is unavailable on a future Linux CI image,
# swap in `sha256sum` (e.g. `sha256sum js/dist/flint-javy.js | cut -d' ' -f1)`).
.PHONY: wasm
wasm: $(JAVY)
	@test "$$($(JAVY) --version)" = "javy $(patsubst v%,%,$(JAVY_VERSION))" || \
	  (echo "expected javy $(patsubst v%,%,$(JAVY_VERSION)), got $$($(JAVY) --version) (rm $(JAVY) or override JAVY_VERSION)"; exit 1)
	@if [ "$(JAVY)" = "bin/javy" ] || [ -n "$(JAVY_BIN_SHA256)" ]; then \
	  test -n "$(JAVY_BIN_SHA256)" || (echo "JAVY_BIN_SHA256 is required for $(JAVY) when overriding JAVY_VERSION=$(JAVY_VERSION)"; exit 1); \
	  got="$$(shasum -a 256 "$(JAVY)" | cut -d' ' -f1)"; \
	  test "$$got" = "$(JAVY_BIN_SHA256)" || (echo "SHA-256 mismatch for $(JAVY): got $$got, want $(JAVY_BIN_SHA256)"; exit 1); \
	fi
	cd js && npm run build
	$(JAVY) build -o compile/flint.wasm js/dist/flint-javy.js
	@printf 'javy: %s\nflint-chart: %s\nbundle-sha256: %s\nbundle-bytes: %s\nwasm-sha256: %s\n' \
	  "$$($(JAVY) --version)" \
	  "$$(cd js && node -p "JSON.parse(require('fs').readFileSync('node_modules/flint-chart/package.json','utf8')).version")" \
	  "$$(shasum -a 256 js/dist/flint-javy.js | cut -d' ' -f1)" \
	  "$$(wc -c < js/dist/flint-javy.js | tr -d ' ')" \
	  "$$(shasum -a 256 compile/flint.wasm | cut -d' ' -f1)" \
	  > compile/flint.wasm.buildinfo
	@ls -la compile/flint.wasm
	@cat compile/flint.wasm.buildinfo

$(JAVY):
	mkdir -p bin
	gh release download $(JAVY_VERSION) -R bytecodealliance/javy --pattern "$(JAVY_ASSET)" -O bin/javy.gz --clobber
	@test -n "$(JAVY_SHA256)" || (rm -f bin/javy.gz; echo "JAVY_SHA256 is required when overriding JAVY_VERSION=$(JAVY_VERSION)"; exit 1)
	@got="$$(shasum -a 256 bin/javy.gz | cut -d' ' -f1)"; \
	  test "$$got" = "$(JAVY_SHA256)" || (rm -f bin/javy.gz; echo "SHA-256 mismatch for $(JAVY_ASSET): got $$got, want $(JAVY_SHA256)"; exit 1)
	gunzip -f bin/javy.gz
	chmod +x bin/javy

.PHONY: browser-shim
browser-shim:
	$(eval FLINT_VER := $(shell cd js && node -e 'const fs=require("fs");console.log(JSON.parse(fs.readFileSync("node_modules/flint-chart/package.json")).version)'))
	cd js && npx esbuild src/entry-browser.ts --bundle --format=esm --platform=browser --target=es2020 --outfile=dist/flintchart-shim.mjs --define:__FLINTCHART_VERSION__='"flint-chart@$(FLINT_VER)"'
	@printf 'source: https://github.com/NimbleMarkets/flint-ntcharts\nref: %s\ncommit: %s\nentry: js/src/entry-browser.ts\nesbuild: %s\nflint-chart: %s\nsha256: %s\nbytes: %s\n' \
	  "$$(git describe --tags --always --dirty)" \
	  "$$(git rev-parse HEAD)$$(test -z "$$(git status --porcelain)" || echo -dirty)" \
	  "$$(cd js && npx esbuild --version)" \
	  "$(FLINT_VER)" \
	  "$$(shasum -a 256 js/dist/flintchart-shim.mjs | cut -d' ' -f1)" \
	  "$$(wc -c < js/dist/flintchart-shim.mjs | tr -d ' ')" \
	  > js/dist/flintchart-shim.PROVENANCE.txt
	@cat js/dist/flintchart-shim.PROVENANCE.txt
# Note: `npm run build:browser` (js/package.json) is for dev builds only and
# stamps a fixed "dev" version; this Makefile target is the one used for
# vendoring/release, and stamps the real flint-chart package version above.
# Vendor into ntshim only from a clean clone of a release tag: `ref` then
# reads as the tag (e.g. v0.1.0) with no -dirty suffix.
