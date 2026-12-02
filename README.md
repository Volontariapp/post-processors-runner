# post-processors-runner

Redis Streams consumers of Volontariapp: each runner reacts to the domain events published by [outbox-runners](https://github.com/Volontariapp/outbox-runners) and applies their side effects in one domain database.

## Overview

- Events travel from a service's `event_queue` table to Redis Streams through outbox-runners; a runner here reads them with consumer groups.
- One runner per domain database. Each runner hosts several post-processors, one per subscribed stream, built on `BasePostProcessor` and `BatchPostProcessor` from [`@volontariapp/post-processors`](https://github.com/Volontariapp/npm-packages/tree/main/packages/post-processors).
- The library provides the read loop, the claim of idle pending messages (`XCLAIM`), an idempotency key per message in Redis, retries, an optional dead-letter stream (`<stream>-dlq`) and a circuit breaker; the runner only declares the streams and the handlers.
- Every runner also consumes the job status streams (`JobOutboxSuccessPostProcessor`, `JobOutboxFailedPostProcessor`), which report the outcome of BullMQ jobs back to the `jobs_outbox` table (a success deletes the row).
- Each runner is a NestJS application (`NestFactory.create`) that listens on its port only for `GET /health` (Terminus `HealthModule` of `@volontariapp/health-check-nest`, PostgreSQL and Redis checks). On `SIGTERM` or `SIGINT`, `PostProcessorRegistry` stops every post-processor before the Redis and PostgreSQL connections close.

## Runners

| Runner | Port | Database |
| :--- | :---: | :--- |
| `post-processor-user` | 4201 | `ms_user` |
| `post-processor-post` | 4202 | `ms_post` |
| `post-processor-event` | 4203 | `ms_event` |
| `post-processor-social` | 4204 | `ms_social` (and Neo4j) |
| `post-processor-storage` | 4205 | `ms_storage` |
| `post-processor-ranking` | 4206 | `ms_ranking` |

Ports and databases are the defaults of each `config/default.config.json`. Stream names below are the Redis keys built in `src/post-processors/**/options`: `getEventStreamName(name)` from `@volontariapp/messaging` returns `stream:<name>`, and the names come from `Streams` in `@volontariapp/shared`.

### post-processor-user

| Stream | Effect |
| :--- | :--- |
| `stream:event:successfully_created` | Evaluates the event host badge |
| `stream:post:successfully_created` | Evaluates the community post badge |
| `stream:post-liked` | Evaluates the social like badge |
| `stream:event-social-wished` | Evaluates the wishlist badge |
| `stream:event:finished` | Evaluates the event finished badges; a second consumer group (suffix `-impact-score`) credits the impact score to the participants |
| `stream:user:deletion:success` | Finalizes the account deletion (`UserService.finalizeDeletion`) |
| `stream:user:job:outbox:success`, `stream:user:job:outbox:failure` | Job status |

Also ships `yarn backfill:badge-counters` (`src/scripts/backfill-badge-counters.ts`, options `--dry-run`, `--user=<uuid>`, `--batch-size=<n>`; run it after `yarn build`).

### post-processor-post

| Stream | Effect |
| :--- | :--- |
| `stream:user:deleted:post` | Purges the user's posts, anonymizes their comments, then acknowledges with `USER_POST_DELETED` or `USER_POST_DELETION_FAILED` |
| `stream:storage:file_scanned`, `stream:storage:file_rejected`, `stream:storage:attachment_rejected` | Updates the scan status of a post media |
| `stream:post:job:outbox:success`, `stream:post:job:outbox:failure` | Job status |

### post-processor-event

| Stream | Effect |
| :--- | :--- |
| `stream:event:created` | Geocodes the event location through OpenStreetMap when `GEOCODING_ENABLED` is true, then updates the event |
| `stream:event:successfully_created` | Sets the event saga status to `DONE` |
| `stream:ws:event-created-feedback` | Handles `EVENT_CREATION_FAILED`: sets the event saga status to `CANCEL` |
| `stream:user:deleted:event` | Deletes the events organized by the user, then acknowledges with `USER_EVENT_DELETED` or `USER_EVENT_DELETION_FAILED` |
| `stream:storage:file_scanned`, `stream:storage:file_rejected`, `stream:storage:attachment_rejected` | Applies the scan result to the event cover |
| `stream:event:job:outbox:success`, `stream:event:job:outbox:failure` | Job status |

### post-processor-social

| Stream | Effect |
| :--- | :--- |
| `stream:social:user` | Creates the user node (`USER_CREATED`) or purges it (`USER_DELETED`) in Neo4j, two consumer groups |
| `stream:event:created`, `stream:event:deleted` | Creates or deletes the event nodes of the participation graph |
| `stream:post-created`, `stream:post-deleted` | Creates and links, or deletes, the post nodes of the publication graph |
| `stream:social:job:outbox:success`, `stream:social:job:outbox:failure` | Job status |

### post-processor-storage

| Stream | Effect |
| :--- | :--- |
| `stream:event:created`, `stream:post-created` | Attaches the confirmed file to the new entity |
| `stream:event:cover_replaced`, `stream:user:avatar_replaced` | Attaches the new file and releases the previous one |
| `stream:event:deleted`, `stream:post-deleted` | Releases the files of the deleted entity |
| `stream:user:deleted:storage` | Marks the user's files for deletion, then acknowledges with `USER_STORAGE_DELETED` or `USER_STORAGE_DELETION_FAILED` |
| `stream:storage:job:outbox:success`, `stream:storage:job:outbox:failure` | Job status |

### post-processor-ranking

Post-processors here never compute a ranking: they record signals and write compute or fan-out jobs that [workers-runners](https://github.com/Volontariapp/workers-runners) (`worker-ranking`) executes.

| Stream | Effect |
| :--- | :--- |
| `stream:social:user` | `USER_CREATED`: requests the computation of both lists of the new user |
| `stream:user:deleted:ranking` | Purges the `ranking_*` data of the user, then acknowledges to the ws-service gather |
| `stream:event-social-wished`, `stream:event-social-unwished` | Updates `ranking_event_wish`, then requests an event list computation |
| `stream:event:created`, `stream:event:finished` | Writes a fan-out job |
| `stream:post-created` | Records the event mention and writes a feed fan-out job |
| `stream:post-deleted` | Removes the event mention |
| `stream:post-liked`, `stream:post-unliked` | Records the like in the like log, without any recomputation |
| `stream:ranking:job:outbox:success`, `stream:ranking:job:outbox:failure` | Job status |

## Getting started

### Prerequisites

- Node.js 24 (the Docker images use `node:24-alpine`)
- Yarn 4 (`corepack enable`)
- PostgreSQL, Redis and, for `post-processor-social`, Neo4j, provided locally by the `ci-tools` docker-compose stack (the `ci-tools` folder is a Git submodule)

### Command center

There is no root `package.json`: each runner is its own Yarn project. The interactive `command.sh` script runs a command in every `post-processor-*` folder.

```bash
git submodule update --init
./command.sh
```

| Option | Action |
| :---: | :--- |
| 1 | `yarn install` in every runner |
| 2 | `yarn build` in every runner |
| 3 | `yarn lint` in every runner |
| 4 | `yarn test` in every runner |
| 5 | Remove `node_modules`, `dist`, `.yarn/cache` and `yarn.lock` |
| 6 | Bump the internal `@volontariapp/*` dependencies |
| 7 | Add or update a package in every runner |
| 8 | Run every runner locally (`yarn start:local`, through `concurrently`) |
| 9 | Update the `ci-tools` submodule |
| 10 | Safe rebase (stash, rebase, pop) |

### One runner

```bash
cd post-processor-event
yarn install
yarn start:local   # NODE_ENV=local, runs src/index.ts with tsx
yarn build && yarn start
yarn test
yarn lint
```

`post-processor-event`, `post-processor-post`, `post-processor-social` and `post-processor-storage` also have `test:integration`.

## Configuration

Configuration is loaded by `@volontariapp/config` from `config/<NODE_ENV>.config.json`, then overridden by the environment variables mapped in each runner's `config/custom-env-vars.json`. The schema is `src/config/custom-config.ts`.

### Common

| Variable | Config key | Description |
| :--- | :--- | :--- |
| `PORT` | `port` | Port of the health endpoint |
| `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME` | `db.*` | PostgreSQL database of the domain |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB_INDEX` | `redis.*` | Redis that holds the streams |
| `POST_PROCESSOR_GROUP_NAME` | `postProcessor.groupName` | Default consumer group (used by the post-processors that do not set their own) |
| `POST_PROCESSOR_STREAM_NAME` | `postProcessor.streamName` | Only logged at startup; the streams are set in the options files |
| `POST_PROCESSOR_BATCH_SIZE` | `postProcessor.batchSize` | Messages read per call (default 1) |
| `POST_PROCESSOR_BLOCK_TIMEOUT` | `postProcessor.blockTimeout` | Blocking read timeout in ms (default 5000) |
| `POST_PROCESSOR_IDEMPOTENCY_TTL_SECONDS` | `postProcessor.idempotencyTtlSeconds` | Lifetime of the idempotency key (default 86400) |
| `POST_PROCESSOR_MAX_RETRIES` | `postProcessor.maxRetries` | Retries of a failing message (default 3) |
| `POST_PROCESSOR_RETRY_DELAY_MS` | `postProcessor.retryDelayMs` | Base retry delay (default 1000) |

### Per runner

| Runner | Variables |
| :--- | :--- |
| `post-processor-user` | `MS_SOCIAL_URL`, `MS_POST_URL` (gRPC), `AUTH_INTERNAL_PRIVATE_KEY_PATH`, `BADGE_POINTS_ENABLED` |
| `post-processor-event` | `GEOCODING_ENABLED`; `OSM_USER_AGENT` is read directly from the environment |
| `post-processor-social` | `BOLT`, `NEO4J_HOST`, `NEO4J_PORT`, `NEO4J_USERNAME`, `NEO4J_PASSWORD`, `NEO4J_DATABASE` |
| `post-processor-ranking` | `RANKING_REQUEST_TTL_SECONDS`, `RANKING_DEBOUNCE_SECONDS` |
| `post-processor-post`, `post-processor-storage` | Common variables only |

## Project structure

```text
post-processors-runner/
├── post-processor-<domain>/
│   ├── config/                  # <env>.config.json and custom-env-vars.json
│   ├── src/
│   │   ├── index.ts             # NestJS bootstrap, health endpoint, shutdown hooks
│   │   ├── app.module.ts
│   │   ├── tracing.ts
│   │   ├── config/
│   │   ├── infrastructure/      # PostgreSQL and Redis modules
│   │   ├── domain/              # domain package wiring, when needed
│   │   └── post-processors/     # *.post-processor.ts, options/, registry, module
│   └── Dockerfile
├── command.sh
├── ci-tools/                    # submodule
└── ARCHITECTURE.md
```

## CI/CD

The workflow `.github/workflows/ci.yml` calls the shared `runner-pipeline.yml` of [ci-tools](https://github.com/Volontariapp/ci-tools) for the changed runners:

- lint, build, integration tests when a runner defines `test:integration`, and package version validation;
- on `main`, a Docker image per changed runner pushed to `ghcr.io/volontariapp/<runner>`, then an update of the [deploy](https://github.com/Volontariapp/deploy) repository, which ArgoCD syncs to the cluster;
- on pull requests labelled `docker-and-e2e`, branch images and the end-to-end suite.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design notes (in French).

## Related repositories

- [npm-packages](https://github.com/Volontariapp/npm-packages): `@volontariapp/post-processors`, `@volontariapp/messaging`, `@volontariapp/shared`, `@volontariapp/domain-*`
- [outbox-runners](https://github.com/Volontariapp/outbox-runners): publishes the events to the streams
- [workers-runners](https://github.com/Volontariapp/workers-runners): executes the jobs written by `post-processor-ranking`
- [ws-service](https://github.com/Volontariapp/ws-service): gathers the account deletion acknowledgements
- [ci-tools](https://github.com/Volontariapp/ci-tools), [deploy](https://github.com/Volontariapp/deploy)
- Organization: https://github.com/Volontariapp
