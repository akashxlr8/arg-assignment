# Makefile — thin, discoverable entry point over ops/*.sh.
#
# The scripts hold the logic and the error handling; make exists so an operator
# can type `make help` and see everything available without reading three files.
# Anything non-trivial belongs in ops/, not here.

SHELL := /bin/bash
.SHELLFLAGS := -eu -o pipefail -c
.DEFAULT_GOAL := help

RUN     := ./ops/run.sh
BACKUP  := ./ops/backup.sh
RESTORE := ./ops/restore.sh

# Override on the command line, e.g. `make status URL=http://localhost:9000`.
URL ?= http://localhost:8080

.PHONY: help build start stop restart status logs test backup restore clean verify

help: ## Show this help
	@printf 'PV Case Review - operations\n\n'
	@printf 'Usage: make <target> [VAR=value]\n\n'
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}'
	@printf '\nVariables:\n'
	@printf '  URL=<base-url>   Service URL for status/backup/restore (default %s)\n' '$(URL)'
	@printf '  FILE=<path>      Backup file, required by `make restore`\n'
	@printf '\nNote: case data lives in memory. `make restart` and `make clean`\n'
	@printf '      discard it - run `make backup` first.\n'

build: ## Build the runtime image
	@$(RUN) build

start: ## Start the stack and wait until healthy
	@$(RUN) start

stop: ## Stop and remove containers (images kept)
	@$(RUN) stop

restart: ## Restart the stack (WARNING: resets all case data to v1)
	@$(RUN) restart

status: ## Show container state, health, and probe /health
	@$(RUN) status

logs: ## Follow container logs
	@$(RUN) logs

test: ## Run the pytest suite inside the Docker test stage
	@$(RUN) test

backup: ## Snapshot all cases to backups/
	@$(BACKUP) --url '$(URL)'

# `make restore FILE=backups/pv-cases-....json`
# The guard is here rather than in the script because make's own error for an
# unset variable would be far less helpful.
restore: ## Restore cases from a backup file (requires FILE=<path>)
ifndef FILE
	$(error FILE is required. Usage: make restore FILE=backups/pv-cases-<timestamp>.json)
endif
	@$(RESTORE) --url '$(URL)' '$(FILE)'

clean: ## Stop the stack and remove its images, volumes, and orphans
	@$(RUN) clean

# Cheap pre-commit gate: catches CRLF shebangs and syntax slips without Docker.
verify: ## Syntax-check the ops scripts (and shellcheck them if available)
	@bash -n ops/run.sh ops/backup.sh ops/restore.sh && echo 'syntax: ok'
	@if command -v shellcheck >/dev/null 2>&1; then \
		shellcheck ops/*.sh && echo 'shellcheck: ok'; \
	else \
		echo 'shellcheck: not installed, skipped'; \
	fi
