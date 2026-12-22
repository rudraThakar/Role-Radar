# ADR 0001: Keep the MVP Simple and Vertical-Slice-First

## Status

Accepted

## Context

The RoleRadar specification includes a broad production architecture: API, web app, workers, PostgreSQL, Kafka, Redis, BullMQ, OpenSearch, MinIO, observability, and deployment infrastructure.

Those are valuable technologies, but introducing all of them at the beginning would make the project harder to understand. The first goal is to build a simple industry-level application with clean boundaries and one complete user-facing workflow.

## Decision

Start with a simple modular monolith:

- One frontend app
- One Node.js + Express backend API
- One PostgreSQL database
- One domain package for business rules
- One simple background job path for polling and matching

The first vertical slice should support:

- Multiple career profiles
- Canonical job records
- Deterministic classification
- Eligibility evaluation
- Match scoring with explanations
- A recommendation feed backed by PostgreSQL

Kafka, Redis, BullMQ, OpenSearch, Kubernetes, and separate deployable workers are not part of the MVP. They may be added later only if they teach a specific concept or solve a real limitation.

## Consequences

Positive:

- Faster learning loop
- Much less infrastructure noise during early domain modeling
- Easier tests for eligibility and ranking
- Clear migration path if event-driven processing is introduced later

Tradeoffs:

- Early architecture will not look like a large distributed system
- Some boundaries must be kept intentionally clean so workers can be extracted later
- Search will initially be simpler than the final OpenSearch design
