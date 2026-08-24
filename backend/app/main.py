from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api import cases, health, queries
from app.config import get_settings
from app.models.errors import ErrorBody, ErrorEnvelope
from app.services.store import InMemoryCaseStore, InMemoryQueryStore, load_seed

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    store = InMemoryCaseStore()
    store.seed(load_seed(settings.seed_file))
    app.state.case_store = store
    app.state.query_store = InMemoryQueryStore()
    yield


app = FastAPI(title="PV Case Review API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _envelope(code: str, message: str, details: list | None = None) -> dict:
    return ErrorEnvelope(
        error=ErrorBody(code=code, message=message, details=details or [])
    ).model_dump()


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    return JSONResponse(
        status_code=400,
        content=_envelope(
            "validation_error", "Request failed validation.", jsonable_encoder(exc.errors())
        ),
    )


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    detail = exc.detail
    if isinstance(detail, dict) and "code" in detail and "message" in detail:
        code, message = detail["code"], detail["message"]
    else:
        code, message = "http_error", str(detail)
    return JSONResponse(status_code=exc.status_code, content=_envelope(code, message))


app.include_router(health.router)
app.include_router(cases.router)
app.include_router(queries.router)
