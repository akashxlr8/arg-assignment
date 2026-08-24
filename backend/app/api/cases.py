from fastapi import APIRouter, Depends, HTTPException, Request

from app.models.case import CaseSnapshot, FollowUpRequest
from app.services.merge import merge_case
from app.services.store import CaseNotFoundError, InMemoryCaseStore

router = APIRouter()


def get_case_store(request: Request) -> InMemoryCaseStore:
    return request.app.state.case_store


def _not_found(case_id: str) -> HTTPException:
    return HTTPException(
        status_code=404,
        detail={"code": "case_not_found", "message": f"Case not found: {case_id}"},
    )


def _case_id_mismatch(url_case_id: str, body_case_id: str) -> HTTPException:
    return HTTPException(
        status_code=400,
        detail={
            "code": "case_id_mismatch",
            "message": (
                f"URL case_id '{url_case_id}' does not match body case_id '{body_case_id}'."
            ),
        },
    )


@router.get("/cases")
def list_cases(store: InMemoryCaseStore = Depends(get_case_store)) -> dict:
    return {
        "cases": [
            {"case_id": c.case_id, "version": c.version, "extracted_at": c.extracted_at}
            for c in store.all_latest()
        ]
    }


@router.get("/cases/{case_id}", response_model=CaseSnapshot)
def get_case(case_id: str, store: InMemoryCaseStore = Depends(get_case_store)) -> CaseSnapshot:
    try:
        return store.latest(case_id)
    except CaseNotFoundError:
        raise _not_found(case_id) from None


@router.post("/cases", response_model=CaseSnapshot)
def upsert_case(
    snapshot: CaseSnapshot, store: InMemoryCaseStore = Depends(get_case_store)
) -> CaseSnapshot:
    """Ops-facing idempotent snapshot upsert, used by restore.sh."""
    store.upsert(snapshot)
    return snapshot


@router.post("/cases/{case_id}/follow-ups", response_model=CaseSnapshot)
def submit_follow_up(
    case_id: str,
    follow_up: FollowUpRequest,
    store: InMemoryCaseStore = Depends(get_case_store),
) -> CaseSnapshot:
    if follow_up.case_id is not None and follow_up.case_id != case_id:
        raise _case_id_mismatch(case_id, follow_up.case_id)

    try:
        stored = store.latest(case_id)
    except CaseNotFoundError:
        raise _not_found(case_id) from None

    merged = merge_case(stored, follow_up)
    store.append_version(merged)
    return merged
