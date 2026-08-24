from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi import Query as QueryParam

from app.models.case import CaseSnapshot
from app.models.query import Query, QueryCreate
from app.services.store import CaseNotFoundError, InMemoryCaseStore, InMemoryQueryStore

router = APIRouter()


def get_case_store(request: Request) -> InMemoryCaseStore:
    return request.app.state.case_store


def get_query_store(request: Request) -> InMemoryQueryStore:
    return request.app.state.query_store


def _not_found(case_id: str) -> HTTPException:
    return HTTPException(
        status_code=404,
        detail={"code": "case_not_found", "message": f"Case not found: {case_id}"},
    )


def _case_id_required() -> HTTPException:
    return HTTPException(
        status_code=400,
        detail={"code": "case_id_required", "message": "Query parameter 'caseId' is required."},
    )


def _invalid_field_path(field_path: str) -> HTTPException:
    return HTTPException(
        status_code=400,
        detail={
            "code": "invalid_field_path",
            "message": f"Field path does not resolve on the latest case version: {field_path}",
        },
    )


def _resolves(snapshot: CaseSnapshot, field_path: str) -> bool:
    section_name, _, field_name = field_path.partition(".")
    section = snapshot.sections.get(section_name)
    return bool(field_name) and section is not None and field_name in section


@router.post("/queries", response_model=Query)
def create_query(
    payload: QueryCreate,
    case_store: InMemoryCaseStore = Depends(get_case_store),
    query_store: InMemoryQueryStore = Depends(get_query_store),
) -> Query:
    try:
        snapshot = case_store.latest(payload.case_id)
    except CaseNotFoundError:
        raise _not_found(payload.case_id) from None

    if not _resolves(snapshot, payload.field_path):
        raise _invalid_field_path(payload.field_path)

    query = Query(case_id=payload.case_id, field_path=payload.field_path, question=payload.question)
    query_store.add(query)
    return query


@router.get("/queries")
def list_queries(
    case_id: str | None = QueryParam(default=None, alias="caseId"),
    case_store: InMemoryCaseStore = Depends(get_case_store),
    query_store: InMemoryQueryStore = Depends(get_query_store),
) -> dict:
    if not case_id:
        raise _case_id_required()
    if not case_store.has_case(case_id):
        raise _not_found(case_id)
    return {"queries": query_store.list_for_case(case_id)}
