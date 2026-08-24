CASE_ID = "PV-2026-0451"


def test_query_round_trips(client):
    create = client.post(
        "/queries",
        json={
            "caseId": CASE_ID,
            "fieldPath": "adverse_event.onset_date",
            "question": "Confirm onset?",
        },
    )
    assert create.status_code == 200
    body = create.json()
    assert body["case_id"] == CASE_ID
    assert body["field_path"] == "adverse_event.onset_date"
    assert body["question"] == "Confirm onset?"
    assert body["status"] == "open"
    assert body["id"]
    assert body["created_at"]

    listing = client.get(f"/queries?caseId={CASE_ID}")
    assert listing.status_code == 200
    assert listing.json()["queries"] == [body]


def test_create_query_accepts_snake_case_body(client):
    response = client.post(
        "/queries",
        json={"case_id": CASE_ID, "field_path": "patient.age", "question": "snake case ok?"},
    )
    assert response.status_code == 200
    assert response.json()["case_id"] == CASE_ID


def test_create_query_unknown_case_returns_404(client):
    response = client.post(
        "/queries", json={"caseId": "NOPE", "fieldPath": "patient.age", "question": "x"}
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "case_not_found"


def test_create_query_bad_field_path_returns_400_naming_path(client):
    response = client.post(
        "/queries", json={"caseId": CASE_ID, "fieldPath": "patient.nope", "question": "x"}
    )
    assert response.status_code == 400
    body = response.json()
    assert body["error"]["code"] == "invalid_field_path"
    assert "patient.nope" in body["error"]["message"]


def test_create_query_blank_question_returns_400(client):
    response = client.post(
        "/queries", json={"caseId": CASE_ID, "fieldPath": "patient.age", "question": "   "}
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "validation_error"


def test_list_queries_without_case_id_returns_400(client):
    response = client.get("/queries")
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "case_id_required"


def test_list_queries_unknown_case_returns_404(client):
    response = client.get("/queries?caseId=NOPE")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "case_not_found"


def test_list_queries_empty_for_case_with_no_queries(client):
    response = client.get(f"/queries?caseId={CASE_ID}")
    assert response.status_code == 200
    assert response.json() == {"queries": []}
