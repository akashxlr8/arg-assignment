from datetime import UTC, datetime
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator


class QueryCreate(BaseModel):
    """A reviewer's request to raise a query against a field, POSTed to /queries."""

    model_config = ConfigDict(populate_by_name=True)

    case_id: str = Field(alias="caseId")
    field_path: str = Field(alias="fieldPath")
    question: str

    @field_validator("question")
    @classmethod
    def _question_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("question must not be blank")
        return value


class Query(BaseModel):
    """A reviewer query as stored and returned by GET /queries."""

    id: str = Field(default_factory=lambda: uuid4().hex)
    case_id: str
    field_path: str
    question: str
    status: Literal["open"] = "open"
    created_at: str = Field(
        default_factory=lambda: datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    )
