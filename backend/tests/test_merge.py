import pytest

from app.models.case import AnnotatedField, CaseSnapshot, FieldInput, FollowUpRequest
from app.services.merge import merge_case


@pytest.fixture
def stored() -> CaseSnapshot:
    return CaseSnapshot(
        case_id="PV-TEST-0001",
        version=1,
        case_classification="significant",
        extracted_at="2026-01-01T00:00:00Z",
        source_document="source.pdf",
        sections={
            "patient": {
                "age": AnnotatedField(value=63, confidence=0.92, source="p.2", status="unchanged"),
                "sex": AnnotatedField(
                    value="male", confidence=0.95, source="p.2", status="unchanged"
                ),
            },
            "reporter": {
                "name": AnnotatedField(
                    value="Dr. Smith", confidence=0.88, source="p.1", status="unchanged"
                ),
            },
        },
        missing_fields=["patient.weight_kg"],
    )


def test_same_value_is_unchanged_with_no_previous_value(stored):
    follow_up = FollowUpRequest(
        sections={"patient": {"age": FieldInput(value=63, confidence=0.97, source="p.3")}}
    )
    field = merge_case(stored, follow_up).sections["patient"]["age"]
    assert field.status == "unchanged"
    assert field.previous_value is None


def test_changed_value_is_overridden_with_previous_fields(stored):
    follow_up = FollowUpRequest(
        sections={"patient": {"age": FieldInput(value=64, confidence=0.90, source="p.4")}}
    )
    field = merge_case(stored, follow_up).sections["patient"]["age"]
    assert field.status == "overridden"
    assert field.value == 64
    assert field.previous_value == 63
    assert field.previous_confidence == 0.92
    assert field.previous_source == "p.2"


def test_new_field_in_existing_section(stored):
    follow_up = FollowUpRequest(
        sections={"patient": {"weight_kg": FieldInput(value=70, confidence=0.80, source="p.5")}}
    )
    merged = merge_case(stored, follow_up)
    assert merged.sections["patient"]["weight_kg"].status == "new"
    assert merged.sections["patient"]["age"].carried_forward is True


def test_entirely_new_section_has_all_fields_new(stored):
    follow_up = FollowUpRequest(
        sections={
            "adverse_event": {
                "onset_date": FieldInput(value="2026-02-01", confidence=0.85, source="p.6")
            }
        }
    )
    merged = merge_case(stored, follow_up)
    assert merged.sections["adverse_event"]["onset_date"].status == "new"


def test_field_absent_from_follow_up_is_carried_forward(stored):
    follow_up = FollowUpRequest(
        sections={"patient": {"age": FieldInput(value=64, confidence=0.90, source="p.4")}}
    )
    sex = merge_case(stored, follow_up).sections["patient"]["sex"]
    assert sex.status == "unchanged"
    assert sex.carried_forward is True
    assert sex.value == "male"


def test_section_absent_from_follow_up_carries_every_field_forward(stored):
    follow_up = FollowUpRequest(
        sections={"patient": {"age": FieldInput(value=64, confidence=0.90, source="p.4")}}
    )
    name = merge_case(stored, follow_up).sections["reporter"]["name"]
    assert name.status == "unchanged"
    assert name.carried_forward is True
    assert name.value == "Dr. Smith"


def test_missing_fields_surfaced(stored):
    follow_up = FollowUpRequest(sections={}, missing_fields=["patient.weight_kg", "reporter.phone"])
    merged = merge_case(stored, follow_up)
    assert merged.missing_fields == ["patient.weight_kg", "reporter.phone"]


def test_missing_fields_defaults_to_empty(stored):
    merged = merge_case(stored, FollowUpRequest(sections={}))
    assert merged.missing_fields == []


def test_unchanged_value_refreshes_confidence_and_source(stored):
    follow_up = FollowUpRequest(
        sections={"patient": {"age": FieldInput(value=63, confidence=0.99, source="p.9")}}
    )
    field = merge_case(stored, follow_up).sections["patient"]["age"]
    assert field.confidence == 0.99
    assert field.source == "p.9"


def test_unchanged_value_keeps_stored_confidence_and_source_when_omitted(stored):
    follow_up = FollowUpRequest(sections={"patient": {"age": FieldInput(value=63)}})
    field = merge_case(stored, follow_up).sections["patient"]["age"]
    assert field.confidence == 0.92
    assert field.source == "p.2"


def test_unchanged_value_explicit_null_confidence_and_source_clear_stored_value(stored):
    follow_up = FollowUpRequest(
        sections={"patient": {"age": FieldInput(value=63, confidence=None, source=None)}}
    )
    field = merge_case(stored, follow_up).sections["patient"]["age"]
    assert field.confidence is None
    assert field.source is None


def test_whitespace_only_difference_is_unchanged(stored):
    follow_up = FollowUpRequest(
        sections={
            "reporter": {"name": FieldInput(value="Dr. Smith  ", confidence=0.90, source="p.1")}
        }
    )
    name = merge_case(stored, follow_up).sections["reporter"]["name"]
    assert name.status == "unchanged"


def test_stored_input_is_not_mutated(stored):
    stored_copy = stored.model_copy(deep=True)
    follow_up = FollowUpRequest(
        sections={"patient": {"age": FieldInput(value=99, confidence=0.50, source="p.x")}}
    )
    merge_case(stored, follow_up)
    assert stored == stored_copy


def test_change_summary_counts(stored):
    follow_up = FollowUpRequest(
        sections={
            "patient": {
                "age": FieldInput(value=64, confidence=0.90, source="p.4"),
                "weight_kg": FieldInput(value=70, confidence=0.80, source="p.5"),
            }
        },
        missing_fields=["reporter.phone"],
    )
    summary = merge_case(stored, follow_up).change_summary
    assert summary.new == 1
    assert summary.overridden == 1
    assert summary.unchanged == 2
    assert summary.carried_forward == 2
    assert summary.missing_fields == 1


def test_version_increments(stored):
    merged = merge_case(stored, FollowUpRequest(sections={}))
    assert merged.version == stored.version + 1


def test_case_metadata_retained_when_follow_up_omits_it(stored):
    merged = merge_case(stored, FollowUpRequest(sections={}))
    assert merged.case_classification == "significant"
    assert merged.extracted_at == "2026-01-01T00:00:00Z"
    assert merged.source_document == "source.pdf"


def test_case_metadata_overridden_when_follow_up_supplies_it(stored):
    follow_up = FollowUpRequest(
        sections={}, case_classification="non-significant", extracted_at="2026-02-01T00:00:00Z"
    )
    merged = merge_case(stored, follow_up)
    assert merged.case_classification == "non-significant"
    assert merged.extracted_at == "2026-02-01T00:00:00Z"
    assert merged.source_document == "source.pdf"


def test_case_metadata_explicit_null_clears_stored_value(stored):
    follow_up = FollowUpRequest(sections={}, case_classification=None)
    merged = merge_case(stored, follow_up)
    assert merged.case_classification is None
    assert merged.extracted_at == "2026-01-01T00:00:00Z"
