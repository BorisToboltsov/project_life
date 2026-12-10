from typing import Any
from uuid import uuid7

from httpx import AsyncClient

from tests.conftest import Account

BODIES: dict[str, dict[str, Any]] = {
    "doctors": {"name": "Doctor", "specialty": "Therapist", "contact": "Phone"},
    "clinics": {"name": "Clinic", "address": "Street", "timezone": "Europe/Moscow"},
    "prescriptions": {"title": "Consultation", "local_date": "2026-10-28", "note": "Original"},
    "items": {"title": "Medicine A", "kind": "medication", "instructions": "As prescribed"},
}


async def create(
    client: AsyncClient, user: Account, resource: str, **fields: Any
) -> tuple[str, dict[str, Any]]:
    path = f"/api/care/{resource}/{uuid7()}"
    body = {**BODIES[resource], **fields}
    result = await client.put(path, headers=user.headers, json=body)
    assert result.status_code == 201, result.text
    return path, body
