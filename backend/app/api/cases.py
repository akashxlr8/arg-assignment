from fastapi import APIRouter, Depends, HTTPException, Request

from app.models.case import CaseSnapshot
from app.services.store import CaseNotFoundError, InMemoryCaseStore

router = APIRouter()


def get_case_store(request: Request) -> InMemoryCaseStore:
    return request.app.state.case_store


def _not_found(case_id: str) -> HTTPException:
    return HTTPException(
        status_code=404,
        detail={"code": "case_not_found", "message": f"Case not found: {case_id}"},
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
