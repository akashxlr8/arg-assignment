"""Pure merge logic for reconciling a follow-up payload with a stored case.

No FastAPI import belongs in this module — it must be directly unit-testable
and reviewable without a test client.
"""

from app.models.case import AnnotatedField, CaseSnapshot, FieldInput, FollowUpRequest


def _values_equal(stored_value: object, incoming_value: object) -> bool:
    return str(stored_value).strip() == str(incoming_value).strip()


def _merge_field(stored: AnnotatedField | None, incoming: FieldInput | None) -> AnnotatedField:
    if incoming is None:
        assert stored is not None  # union of section/field names guarantees one side is present
        return AnnotatedField(
            value=stored.value,
            confidence=stored.confidence,
            source=stored.source,
            status="unchanged",
            carried_forward=True,
        )

    if stored is None:
        return AnnotatedField(
            value=incoming.value,
            confidence=incoming.confidence,
            source=incoming.source,
            status="new",
        )

    if _values_equal(stored.value, incoming.value):
        return AnnotatedField(
            value=incoming.value,
            confidence=incoming.confidence
            if incoming.confidence is not None
            else stored.confidence,
            source=incoming.source if incoming.source is not None else stored.source,
            status="unchanged",
        )

    return AnnotatedField(
        value=incoming.value,
        confidence=incoming.confidence,
        source=incoming.source,
        status="overridden",
        previous_value=stored.value,
        previous_confidence=stored.confidence,
        previous_source=stored.source,
    )


def _ordered_union(stored_keys: list[str], incoming_keys: list[str]) -> list[str]:
    ordered = list(stored_keys)
    ordered.extend(key for key in incoming_keys if key not in stored_keys)
    return ordered


def merge_case(stored: CaseSnapshot, follow_up: FollowUpRequest) -> CaseSnapshot:
    """Merge a partial follow-up onto the stored case. Does not mutate `stored`."""
    sections: dict[str, dict[str, AnnotatedField]] = {}

    for section_name in _ordered_union(list(stored.sections), list(follow_up.sections)):
        stored_fields = stored.sections.get(section_name, {})
        incoming_fields = follow_up.sections.get(section_name, {})

        sections[section_name] = {
            field_name: _merge_field(stored_fields.get(field_name), incoming_fields.get(field_name))
            for field_name in _ordered_union(list(stored_fields), list(incoming_fields))
        }

    return CaseSnapshot(
        case_id=stored.case_id,
        version=stored.version + 1,
        case_classification=follow_up.case_classification
        if follow_up.case_classification is not None
        else stored.case_classification,
        extracted_at=follow_up.extracted_at
        if follow_up.extracted_at is not None
        else stored.extracted_at,
        source_document=follow_up.source_document
        if follow_up.source_document is not None
        else stored.source_document,
        sections=sections,
        missing_fields=follow_up.missing_fields,
    )
