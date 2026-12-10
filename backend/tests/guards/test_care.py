"""Care ownership, source snapshots, immutable kind and original preservation."""

import asyncio
import hashlib
import io
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid7

import pytest
from httpx import AsyncClient
from pypdf import PdfWriter
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import attachments
from app.file_backup import BACKUP_OBJECTS_SQL
from app.models import Attachment, CareItem, CarePrescription
from tests.care import BODIES, create
from tests.conftest import MakeUser
from tests.guards.test_attachments import MemoryStorage, image_bytes

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize("kind", list(BODIES))
async def test_crud_isolated_retry_archive_restore(
    client: AsyncClient, make_user: MakeUser, kind: str
) -> None:
    user, other = await make_user(), await make_user()
    path, body = await create(client, user, kind)
    assert (await client.put(path, headers=user.headers, json=body)).status_code == 200
    assert len((await client.get(f"/api/care/{kind}", headers=user.headers)).json()) == 1
    assert (await client.get(f"/api/care/{kind}", headers=other.headers)).json() == []
    assert (await client.put(path, headers=other.headers, json=body)).status_code == 404
    assert (await client.delete(path, headers=other.headers)).status_code == 404
    assert (await client.delete(path, headers=user.headers)).status_code == 204
    archived = (await client.get(f"/api/care/{kind}", headers=user.headers)).json()[0]
    assert archived["archived_at"] is not None
    assert (await client.delete(path, headers=user.headers)).status_code == 204
    assert (await client.put(path, headers=user.headers, json=body)).json()["archived_at"] is None
    changed = {**body, ("name" if kind in {"doctors", "clinics"} else "title"): "Changed"}
    assert (await client.put(path, headers=user.headers, json=changed)).status_code == 200
    assert (await client.delete(path + "0", headers=user.headers)).status_code == 422
    assert (
        await client.delete(f"/api/care/{kind}/{uuid7()}", headers=user.headers)
    ).status_code == 404


async def test_prescription_snapshots_survive_directory_edits_and_retry(
    client: AsyncClient, make_user: MakeUser
) -> None:
    user = await make_user()
    doctor, doctor_body = await create(client, user, "doctors")
    clinic, clinic_body = await create(client, user, "clinics")
    path, body = await create(
        client,
        user,
        "prescriptions",
        doctor_id=doctor.rsplit("/", 1)[1],
        clinic_id=clinic.rsplit("/", 1)[1],
    )
    original = (await client.get(path, headers=user.headers)).json()
    await client.put(doctor, headers=user.headers, json={**doctor_body, "name": "New doctor name"})
    await client.put(clinic, headers=user.headers, json={**clinic_body, "address": "New address"})
    await client.delete(doctor, headers=user.headers)
    saved = await client.put(path, headers=user.headers, json={**body, "note": "Updated note"})
    assert saved.status_code == 200
    assert saved.json()["doctor_snapshot"] == original["doctor_snapshot"]
    assert saved.json()["clinic_snapshot"] == original["clinic_snapshot"]
    assert (
        await client.put(f"/api/care/prescriptions/{uuid7()}", headers=user.headers, json=body)
    ).status_code == 409
    second, _ = await create(client, user, "doctors", name="Second")
    changed = await client.put(
        path,
        headers=user.headers,
        json={**body, "doctor_id": second.rsplit("/", 1)[1], "clinic_id": None},
    )
    assert changed.json()["doctor_snapshot"]["name"] == "Second"
    assert changed.json()["clinic_snapshot"] is None


@pytest.mark.parametrize("kind", ["medication", "lab", "procedure", "visit"])
async def test_items_keep_kind_and_parent_and_archive_preserves_them(
    client: AsyncClient, make_user: MakeUser, kind: str
) -> None:
    user = await make_user()
    sheet, _ = await create(client, user, "prescriptions")
    sheet_id = sheet.rsplit("/", 1)[1]
    path, body = await create(client, user, "items", prescription_id=sheet_id, kind=kind)
    listed = await client.get(
        "/api/care/items", headers=user.headers, params={"prescription_id": sheet_id}
    )
    assert len(listed.json()) == 1
    assert (await client.get(path, headers=user.headers)).json()["kind"] == kind
    for changed in ({"kind": "visit" if kind != "visit" else "lab"}, {"prescription_id": None}):
        assert (
            await client.put(path, headers=user.headers, json={**body, **changed})
        ).status_code == 409
    await client.delete(sheet, headers=user.headers)
    assert (await client.get(path, headers=user.headers)).json()["title"] == body["title"]
    assert (await client.put(path, headers=user.headers, json=body)).status_code == 409
    assert len((await client.get("/api/care/items", headers=user.headers)).json()) == 1


async def test_foreign_references_are_rejected(client: AsyncClient, make_user: MakeUser) -> None:
    user, other = await make_user(), await make_user()
    for kind, field in [("doctors", "doctor_id"), ("clinics", "clinic_id")]:
        foreign, _ = await create(client, other, kind)
        result = await client.put(
            f"/api/care/prescriptions/{uuid7()}",
            headers=user.headers,
            json={**BODIES["prescriptions"], field: foreign.rsplit("/", 1)[1]},
        )
        assert result.status_code == 404
    sheet, _ = await create(client, other, "prescriptions")
    foreign_id = sheet.rsplit("/", 1)[1]
    assert (
        await client.get(
            "/api/care/items", headers=user.headers, params={"prescription_id": foreign_id}
        )
    ).status_code == 404
    assert (
        await client.put(
            f"/api/care/items/{uuid7()}",
            headers=user.headers,
            json={**BODIES["items"], "prescription_id": foreign_id},
        )
    ).status_code == 404


@pytest.mark.parametrize(
    ("kind", "changes"),
    [
        ("clinics", {"timezone": "Mars/Unknown"}),
        ("clinics", {"timezone": "../UTC"}),
        ("items", {"kind": "visit", "strength": "1 mg"}),
        ("items", {"kind": "lab", "medication_form": "pill"}),
        ("items", {"kind": "bad"}),
        ("prescriptions", {"title": " "}),
        ("doctors", {"name": "x" * 121}),
        ("prescriptions", {"local_date": "2026-02-30"}),
        ("doctors", {"user_id": str(uuid7())}),
    ],
)
async def test_validation(
    client: AsyncClient, make_user: MakeUser, kind: str, changes: dict[str, Any]
) -> None:
    user = await make_user()
    response = await client.put(
        f"/api/care/{kind}/{uuid7()}", headers=user.headers, json={**BODIES[kind], **changes}
    )
    assert response.status_code == 422


async def test_concurrent_creation_does_not_duplicate(
    client: AsyncClient, make_user: MakeUser
) -> None:
    user = await make_user()
    path = f"/api/care/prescriptions/{uuid7()}"
    replies = await asyncio.gather(
        *(client.put(path, headers=user.headers, json=BODIES["prescriptions"]) for _ in range(2))
    )
    assert sorted(reply.status_code for reply in replies) == [200, 201]
    assert len((await client.get("/api/care/prescriptions", headers=user.headers)).json()) == 1


@pytest.mark.parametrize("pdf", [False, True])
async def test_originals_archive_backup_and_parent_deletion(
    client: AsyncClient,
    make_user: MakeUser,
    db: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    pdf: bool,
) -> None:
    storage = MemoryStorage()
    monkeypatch.setattr(attachments, "file_storage", lambda: storage)
    user, other = await make_user(), await make_user()
    sheet, _ = await create(client, user, "prescriptions")
    sheet_id, file_id = UUID(sheet.rsplit("/", 1)[1]), uuid7()
    data = image_bytes()
    if pdf:
        writer = PdfWriter()
        writer.add_blank_page(width=100, height=100)
        stream = io.BytesIO()
        writer.write(stream)
        data = stream.getvalue()
    body = {
        "name": "original.pdf" if pdf else "original.png",
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    url = f"{sheet}/files/{file_id}"
    assert (await client.put(url, headers=user.headers, json=body)).status_code == 201
    assert (await client.put(url, headers=user.headers, json=body)).status_code == 200
    row = await db.get(Attachment, file_id)
    assert row is not None
    storage.data[row.object_key] = data
    assert (
        await client.post(f"/api/files/{file_id}/parts", headers=user.headers)
    ).status_code == 200
    assert (
        await client.post(f"/api/files/{file_id}/complete", headers=user.headers)
    ).status_code == 200
    await client.delete(sheet, headers=user.headers)
    assert (await client.get(f"{sheet}/files", headers=user.headers)).json()[0]["id"] == str(
        file_id
    )
    assert (await client.get(f"/api/files/{file_id}/content", headers=user.headers)).content == data
    assert row.object_key in list(await db.scalars(text(BACKUP_OBJECTS_SQL)))
    await db.commit()
    for method, suffix in [
        ("GET", "content"),
        ("POST", "parts"),
        ("POST", "complete"),
        ("DELETE", ""),
    ]:
        path = f"/api/files/{file_id}" + (f"/{suffix}" if suffix else "")
        assert (await client.request(method, path, headers=other.headers)).status_code == 404
    # A file key cannot be moved to another parent, even of the same owner.
    second, _ = await create(client, user, "prescriptions")
    assert (
        await client.put(f"{second}/files/{file_id}", headers=user.headers, json=body)
    ).status_code == 404
    # Physical deletion is not exposed in 0.14.0; the database lifecycle is still guarded.
    sheet_row = await db.get(CarePrescription, sheet_id)
    assert sheet_row is not None
    await db.delete(sheet_row)
    await db.commit()
    await db.refresh(row)
    assert row.prescription_id is None
    for method, suffix in [
        ("GET", "content"),
        ("POST", "parts"),
        ("POST", "complete"),
        ("DELETE", ""),
    ]:
        path = f"/api/files/{file_id}" + (f"/{suffix}" if suffix else "")
        assert (await client.request(method, path, headers=user.headers)).status_code == 404
    assert row.object_key not in list(await db.scalars(text(BACKUP_OBJECTS_SQL)))


async def test_database_rejects_foreign_relations_and_multiple_file_parents(
    client: AsyncClient, make_user: MakeUser, db: AsyncSession
) -> None:
    user, other = await make_user(), await make_user()
    doctor, _ = await create(client, user, "doctors")
    sheet, _ = await create(client, user, "prescriptions")
    doctor_id, sheet_id = UUID(doctor.rsplit("/", 1)[1]), UUID(sheet.rsplit("/", 1)[1])
    rows = [
        CarePrescription(
            id=uuid7(),
            user_id=UUID(other.id),
            title="Foreign",
            local_date=datetime.now(UTC).date(),
            doctor_id=doctor_id,
        ),
        CareItem(
            id=uuid7(),
            user_id=UUID(other.id),
            prescription_id=sheet_id,
            kind="visit",
            title="Foreign",
        ),
        Attachment(
            id=uuid7(),
            user_id=UUID(other.id),
            prescription_id=sheet_id,
            name="file",
            size=1,
            sha256="0" * 64,
            state="uploading",
            object_key=str(uuid7()),
            expires_at=datetime.now(UTC) + timedelta(days=1),
        ),
    ]
    for row in rows:
        db.add(row)
        with pytest.raises(IntegrityError):
            await db.commit()
        await db.rollback()
    from tests.labs import add_report

    report = await add_report(client, user)
    db.add(
        Attachment(
            id=uuid7(),
            user_id=UUID(user.id),
            prescription_id=sheet_id,
            report_id=UUID(report),
            name="file",
            size=1,
            sha256="0" * 64,
            state="uploading",
            object_key=str(uuid7()),
            expires_at=datetime.now(UTC) + timedelta(days=1),
        )
    )
    with pytest.raises(IntegrityError):
        await db.commit()
    await db.rollback()


async def test_cleanup_keeps_archived_original_and_removes_orphan(
    client: AsyncClient, make_user: MakeUser, db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app import file_maintenance

    user = await make_user()
    sheet, _ = await create(client, user, "prescriptions")
    sheet_id = UUID(sheet.rsplit("/", 1)[1])
    await client.delete(sheet, headers=user.headers)
    key = str(uuid7())
    db.add(
        Attachment(
            id=uuid7(),
            user_id=UUID(user.id),
            prescription_id=sheet_id,
            name="file",
            size=1,
            sha256="0" * 64,
            state="ready",
            object_key=key,
            expires_at=datetime.now(UTC) - timedelta(days=2),
        )
    )
    await db.commit()

    class CleanupStorage:
        objects = "objects"
        staging = "staging"

        def delete(self, object_key: str) -> None:
            assert object_key == key

        def list_objects(self, bucket: str) -> list[Any]:
            return []

        def list_uploads(self) -> list[Any]:
            return []

    monkeypatch.setattr(file_maintenance, "file_storage", CleanupStorage)
    assert await file_maintenance.cleanup() == 0
    sheet_row = await db.get(CarePrescription, sheet_id)
    assert sheet_row is not None
    await db.delete(sheet_row)
    await db.commit()
    assert await file_maintenance.cleanup() == 1
    assert await db.scalar(select(Attachment.id).where(Attachment.object_key == key)) is None
