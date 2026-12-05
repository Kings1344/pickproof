NS ?= kingsley

.PHONY: test test-gno test-verify test-web sync dev web

## test: everything that can run (Gno packages, Go verifier, JS app logic)
test: sync test-gno test-verify test-web

test-gno:
	gno test -v ./gno.land/p/$(NS)/fairdraw ./gno.land/r/$(NS)/pickproof

test-verify:
	cd verify && go test ./...

test-web:
	node web/test/fairdraw.test.mjs
	node web/test/verify.test.mjs

## sync: the verifier runs the exact same fairdraw file as the chain
sync:
	mkdir -p verify/fairdraw
	cp gno.land/p/$(NS)/fairdraw/fairdraw.gno verify/fairdraw/fairdraw.go
	cp gno.land/p/$(NS)/fairdraw/fairdraw_test.gno verify/fairdraw/fairdraw_test.go

## dev: local chain with every package loaded (gnoweb on http://localhost:8888)
dev:
	gnodev ./gno.land/p/$(NS)/drand ./gno.land/r/$(NS)/drand ./gno.land/p/$(NS)/fairdraw ./gno.land/r/$(NS)/pickproof

## web: serve the app on http://localhost:8080
web:
	python3 -m http.server 8080 --directory web
