CASE_ID = "PV-2026-0451"


def test_bootstrap_case_present_and_annotated(client):
    response = client.get(f"/cases/{CASE_ID}")
    assert response.status_code == 200
    case = response.json()

    assert case["case_id"] == CASE_ID
    assert case["version"] == 1

    age = case["sections"]["patient"]["age"]
    assert age["value"] == "62"
    assert age["confidence"] == 0.91
    assert age["source"] == "p.2 §1"
    assert age["status"] == "unchanged"
    assert age["carried_forward"] is False
    assert age["previous_value"] is None


def test_get_unknown_case_returns_404_envelope(client):
    response = client.get("/cases/NOPE")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "case_not_found"


def test_list_cases_includes_bootstrap_case(client):
    response = client.get("/cases")
    assert response.status_code == 200
    listed = {c["case_id"]: c for c in response.json()["cases"]}
    assert listed[CASE_ID]["version"] == 1


def test_follow_up_merges_and_persists(client):
    payload = {
        "sections": {
            "patient": {"age": {"value": "63", "confidence": 0.90, "source": "p.6 §1"}},
            "adverse_event": {
                "seriousness": {"value": "Serious", "confidence": 0.88, "source": "p.6 §2"}
            },
        },
        "missing_fields": ["reporter.contact"],
    }

    response = client.post(f"/cases/{CASE_ID}/follow-ups", json=payload)
    assert response.status_code == 200
    merged = response.json()

    age = merged["sections"]["patient"]["age"]
    assert age["status"] == "overridden"
    assert age["previous_value"] == "62"

    seriousness = merged["sections"]["adverse_event"]["seriousness"]
    assert seriousness["status"] == "overridden"

    unchanged_field = merged["sections"]["patient"]["sex"]
    assert unchanged_field["status"] == "unchanged"
    assert unchanged_field["carried_forward"] is True

    assert merged["missing_fields"] == ["reporter.contact"]
    assert merged["version"] == 2

    follow_up_get = client.get(f"/cases/{CASE_ID}")
    assert follow_up_get.status_code == 200
    assert follow_up_get.json() == merged


def test_follow_up_unknown_case_returns_404(client):
    response = client.post("/cases/NOPE/follow-ups", json={"sections": {}})
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "case_not_found"


def test_follow_up_case_id_mismatch_returns_400_naming_both_ids(client):
    response = client.post(
        f"/cases/{CASE_ID}/follow-ups",
        json={"case_id": "PV-9999-0001", "sections": {}},
    )
    assert response.status_code == 400
    body = response.json()
    assert body["error"]["code"] == "case_id_mismatch"
    assert CASE_ID in body["error"]["message"]
    assert "PV-9999-0001" in body["error"]["message"]


def test_follow_up_confidence_above_range_returns_400(client):
    response = client.post(
        f"/cases/{CASE_ID}/follow-ups",
        json={"sections": {"patient": {"age": {"value": "63", "confidence": 1.4}}}},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "validation_error"


def test_follow_up_confidence_below_range_returns_400(client):
    response = client.post(
        f"/cases/{CASE_ID}/follow-ups",
        json={"sections": {"patient": {"age": {"value": "63", "confidence": -0.1}}}},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "validation_error"


def test_backup_round_trip_preserves_merged_state(client):
    follow_up = {
        "sections": {"patient": {"age": {"value": "63", "confidence": 0.90, "source": "p.6 §1"}}}
    }
    merged = client.post(f"/cases/{CASE_ID}/follow-ups", json=follow_up).json()

    snapshot = client.get(f"/cases/{CASE_ID}").json()
    assert snapshot == merged

    restored = client.post("/cases", json=snapshot)
    assert restored.status_code == 200
    assert restored.json() == snapshot
    assert client.get(f"/cases/{CASE_ID}").json() == snapshot


def test_upsert_case_is_idempotent(client):
    snapshot = client.get(f"/cases/{CASE_ID}").json()

    first = client.post("/cases", json=snapshot)
    assert first.status_code == 200
    assert first.json()["version"] == snapshot["version"]

    second = client.post("/cases", json=snapshot)
    assert second.json()["version"] == snapshot["version"]

    assert client.get(f"/cases/{CASE_ID}").json() == snapshot


def test_upsert_case_creates_case_if_absent(client):
    snapshot = client.get(f"/cases/{CASE_ID}").json()
    snapshot["case_id"] = "PV-2026-9999"

    response = client.post("/cases", json=snapshot)
    assert response.status_code == 200

    fetched = client.get("/cases/PV-2026-9999")
    assert fetched.status_code == 200
    assert fetched.json()["case_id"] == "PV-2026-9999"
