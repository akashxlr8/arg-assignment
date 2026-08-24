CASE_ID = "PV-2026-0451"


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
