# Documentation index

| Doc | Area | Status | Summary |
|---|---|---|---|
| [backend-service-foundations](backend-service-foundations.md) | backend | implemented | App scaffold: FastAPI instance, `GET /health`, uniform error envelope (Starlette exception routing fix), CORS, env-driven settings |
| [backend-case-api](backend-case-api.md) | backend | implemented | Case models, in-memory store, seed bootstrap; all four endpoints: `GET /cases`, `GET /cases/{case_id}`, `POST /cases/{case_id}/follow-ups`, `POST /cases` with merge semantics and ops idempotency |
| [backend-queries-api](backend-queries-api.md) | backend | implemented | Reviewer query creation and listing: `POST /queries` (validates field path against latest case version), `GET /queries?caseId=` (lists queries in order, with UUID and timestamp) |
