import json
from pathlib import Path

from app.models.case import AnnotatedField, CaseSnapshot
from app.models.query import Query


class CaseNotFoundError(Exception):
    def __init__(self, case_id: str):
        self.case_id = case_id
        super().__init__(f"Case not found: {case_id}")


class InMemoryCaseStore:
    """Holds every version of every case; the latest version is last in each list."""

    def __init__(self) -> None:
        self._versions: dict[str, list[CaseSnapshot]] = {}

    def upsert(self, snapshot: CaseSnapshot) -> None:
        """Ops-facing snapshot replace: overwrites all stored history for this case_id.

        Calling this with the same snapshot twice is a no-op — that idempotency is
        what makes restore.sh safe to re-run.
        """
        self._versions[snapshot.case_id] = [snapshot]

    def seed(self, snapshot: CaseSnapshot) -> None:
        self.upsert(snapshot)

    def latest(self, case_id: str) -> CaseSnapshot:
        versions = self._versions.get(case_id)
        if not versions:
            raise CaseNotFoundError(case_id)
        return versions[-1]

    def all_latest(self) -> list[CaseSnapshot]:
        return [versions[-1] for versions in self._versions.values()]

    def append_version(self, snapshot: CaseSnapshot) -> None:
        self._versions.setdefault(snapshot.case_id, []).append(snapshot)

    def has_case(self, case_id: str) -> bool:
        return case_id in self._versions


class InMemoryQueryStore:
    """Holds reviewer queries, keyed by case_id, in creation order."""

    def __init__(self) -> None:
        self._queries: dict[str, list[Query]] = {}

    def add(self, query: Query) -> None:
        self._queries.setdefault(query.case_id, []).append(query)

    def list_for_case(self, case_id: str) -> list[Query]:
        return list(self._queries.get(case_id, []))


def load_seed(path: Path) -> CaseSnapshot:
    """Load a raw (unannotated) case JSON file as version 1, every field marked unchanged."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    sections = {
        section_name: {
            field_name: AnnotatedField(status="unchanged", **field_data)
            for field_name, field_data in fields.items()
        }
        for section_name, fields in raw.get("sections", {}).items()
    }
    return CaseSnapshot(
        case_id=raw["case_id"],
        version=raw.get("version", 1),
        case_classification=raw.get("case_classification"),
        extracted_at=raw.get("extracted_at"),
        source_document=raw.get("source_document"),
        sections=sections,
        missing_fields=raw.get("missing_fields", []),
    )
