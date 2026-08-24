from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

FieldValue = str | int | float | bool | None


class FieldInput(BaseModel):
    """One AI-extracted field, as submitted by an extraction (initial or follow-up)."""

    value: FieldValue
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    source: str | None = None


class AnnotatedField(FieldInput):
    """A field as shown to the reviewer, carrying its diff status against the prior version."""

    status: Literal["new", "overridden", "unchanged"]
    previous_value: FieldValue = None
    previous_confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    previous_source: str | None = None
    carried_forward: bool = False


class ChangeSummary(BaseModel):
    new: int = 0
    overridden: int = 0
    unchanged: int = 0
    carried_forward: int = 0
    missing_fields: int = 0


class CaseSnapshot(BaseModel):
    """The canonical full-case document: stored state, GET responses, and POST /cases bodies."""

    case_id: str
    version: int
    case_classification: str | None = None
    extracted_at: str | None = None
    source_document: str | None = None
    sections: dict[str, dict[str, AnnotatedField]] = {}
    missing_fields: list[Any] = []

    @computed_field
    @property
    def change_summary(self) -> ChangeSummary:
        summary = ChangeSummary(missing_fields=len(self.missing_fields))
        for fields in self.sections.values():
            for field in fields.values():
                if field.status == "new":
                    summary.new += 1
                elif field.status == "overridden":
                    summary.overridden += 1
                else:
                    summary.unchanged += 1
                if field.carried_forward:
                    summary.carried_forward += 1
        return summary


class FollowUpRequest(BaseModel):
    """A partial re-extraction merged onto a stored CaseSnapshot; fields may be omitted."""

    model_config = ConfigDict(extra="ignore")

    case_id: str | None = None
    version: int | None = None
    case_classification: str | None = None
    extracted_at: str | None = None
    source_document: str | None = None
    sections: dict[str, dict[str, FieldInput]] = {}
    missing_fields: list[Any] = []
