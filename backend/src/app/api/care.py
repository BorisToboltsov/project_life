"""Owner-isolated care records and stable prescription source snapshots."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import select

from app.api.deps import CurrentUser
from app.care_schemas import (
    CareIn,
    CareItemIn,
    CareItemOut,
    ClinicIn,
    ClinicOut,
    DoctorIn,
    DoctorOut,
    PrescriptionIn,
    PrescriptionOut,
)
from app.db import SessionDep
from app.errors import ApiError, ErrorCode, error_responses
from app.models import CareClinic, CareDoctor, CareItem, CarePrescription, User
from app.models.care import CareRecord
from app.schemas import RecordId

router = APIRouter(prefix="/care", tags=["care"], responses=error_responses(404, 409))


async def own[T: CareRecord](db: SessionDep, model: type[T], record_id: UUID, user_id: UUID) -> T:
    row = await db.get(model, record_id, with_for_update=True)
    if row is None or row.user_id != user_id:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return row


async def own_prescription(db: SessionDep, record_id: UUID, user_id: UUID) -> CarePrescription:
    return await own(db, CarePrescription, record_id, user_id)


async def editable[T: CareRecord](
    db: SessionDep, model: type[T], record_id: UUID, user_id: UUID
) -> T | None:
    # A shared lock order serializes retrying creates and reference/archive changes.
    await db.scalar(select(User.id).where(User.id == user_id).with_for_update())
    row = await db.get(model, record_id, with_for_update=True)
    if row is not None and row.user_id != user_id:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return row


def apply(row: CareRecord, body: CareIn) -> None:
    for key, value in body.model_dump(exclude={"archived"}).items():
        setattr(row, key, value)
    row.archived_at = (row.archived_at or datetime.now(UTC)) if body.archived else None


async def archive(db: SessionDep, model: type[CareRecord], record_id: UUID, user_id: UUID) -> None:
    row = await editable(db, model, record_id, user_id)
    if row is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    row.archived_at = row.archived_at or datetime.now(UTC)
    await db.commit()


@router.get("/prescriptions")
async def list_prescriptions(user: CurrentUser, db: SessionDep) -> list[PrescriptionOut]:
    rows = await db.scalars(
        select(CarePrescription)
        .where(CarePrescription.user_id == user.id)
        .order_by(CarePrescription.local_date.desc(), CarePrescription.id)
    )
    return [PrescriptionOut.model_validate(row) for row in rows]


@router.get("/prescriptions/{record_id}")
async def get_prescription(
    record_id: RecordId, user: CurrentUser, db: SessionDep
) -> PrescriptionOut:
    return PrescriptionOut.model_validate(await own_prescription(db, record_id, user.id))


@router.put("/prescriptions/{record_id}", responses={201: {"model": PrescriptionOut}})
async def save_prescription(
    record_id: RecordId, body: PrescriptionIn, user: CurrentUser, db: SessionDep, response: Response
) -> PrescriptionOut:
    row = await editable(db, CarePrescription, record_id, user.id)
    if row is None:
        row = CarePrescription(id=record_id, user_id=user.id)
        response.status_code = 201
    # Keep source snapshots when the selected reference stays the same, including retries.
    for field, model, fields in (
        ("doctor", CareDoctor, ("name", "specialty", "contact", "note")),
        ("clinic", CareClinic, ("name", "address", "contact", "timezone", "note")),
    ):
        ref_id = getattr(body, field + "_id")
        if ref_id is not None:
            source = await own(db, model, ref_id, user.id)
            changed = getattr(row, field + "_id") != ref_id
            if changed and source.archived_at is not None:
                raise ApiError(409, ErrorCode.CARE_ARCHIVED)
            if changed:
                setattr(row, field + "_snapshot", {key: getattr(source, key) for key in fields})
        else:
            setattr(row, field + "_snapshot", None)
    apply(row, body)
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return PrescriptionOut.model_validate(row)


@router.delete("/prescriptions/{record_id}", status_code=204)
async def archive_prescription(record_id: RecordId, user: CurrentUser, db: SessionDep) -> None:
    await archive(db, CarePrescription, record_id, user.id)


@router.get("/items")
async def list_items(
    user: CurrentUser, db: SessionDep, prescription_id: RecordId | None = None
) -> list[CareItemOut]:
    query = (
        select(CareItem)
        .where(CareItem.user_id == user.id)
        .order_by(CareItem.created_at, CareItem.id)
    )
    if prescription_id is not None:
        await own_prescription(db, prescription_id, user.id)
        query = query.where(CareItem.prescription_id == prescription_id)
    return [CareItemOut.model_validate(row) for row in await db.scalars(query)]


@router.get("/items/{record_id}")
async def get_item(record_id: RecordId, user: CurrentUser, db: SessionDep) -> CareItemOut:
    return CareItemOut.model_validate(await own(db, CareItem, record_id, user.id))


@router.put("/items/{record_id}", responses={201: {"model": CareItemOut}})
async def save_item(
    record_id: RecordId, body: CareItemIn, user: CurrentUser, db: SessionDep, response: Response
) -> CareItemOut:
    row = await editable(db, CareItem, record_id, user.id)
    if row is not None and (row.kind != body.kind or row.prescription_id != body.prescription_id):
        raise ApiError(409, ErrorCode.CARE_ITEM_IMMUTABLE)
    if body.prescription_id is not None:
        parent = await own_prescription(db, body.prescription_id, user.id)
        if parent.archived_at is not None:
            raise ApiError(409, ErrorCode.CARE_ARCHIVED)
    if row is None:
        row = CareItem(id=record_id, user_id=user.id)
        response.status_code = 201
    apply(row, body)
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return CareItemOut.model_validate(row)


@router.delete("/items/{record_id}", status_code=204)
async def archive_item(record_id: RecordId, user: CurrentUser, db: SessionDep) -> None:
    await archive(db, CareItem, record_id, user.id)


@router.get("/doctors")
async def list_doctors(user: CurrentUser, db: SessionDep) -> list[DoctorOut]:
    rows = await db.scalars(
        select(CareDoctor)
        .where(CareDoctor.user_id == user.id)
        .order_by(CareDoctor.name, CareDoctor.id)
    )
    return [DoctorOut.model_validate(row) for row in rows]


@router.put("/doctors/{record_id}", responses={201: {"model": DoctorOut}})
async def save_doctors(
    record_id: RecordId, body: DoctorIn, user: CurrentUser, db: SessionDep, response: Response
) -> DoctorOut:
    row = await editable(db, CareDoctor, record_id, user.id)
    if row is None:
        row = CareDoctor(id=record_id, user_id=user.id)
        response.status_code = 201
    apply(row, body)
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return DoctorOut.model_validate(row)


@router.delete("/doctors/{record_id}", status_code=204)
async def archive_doctors(record_id: RecordId, user: CurrentUser, db: SessionDep) -> None:
    await archive(db, CareDoctor, record_id, user.id)


@router.get("/clinics")
async def list_clinics(user: CurrentUser, db: SessionDep) -> list[ClinicOut]:
    rows = await db.scalars(
        select(CareClinic)
        .where(CareClinic.user_id == user.id)
        .order_by(CareClinic.name, CareClinic.id)
    )
    return [ClinicOut.model_validate(row) for row in rows]


@router.put("/clinics/{record_id}", responses={201: {"model": ClinicOut}})
async def save_clinics(
    record_id: RecordId, body: ClinicIn, user: CurrentUser, db: SessionDep, response: Response
) -> ClinicOut:
    row = await editable(db, CareClinic, record_id, user.id)
    if row is None:
        row = CareClinic(id=record_id, user_id=user.id)
        response.status_code = 201
    apply(row, body)
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return ClinicOut.model_validate(row)


@router.delete("/clinics/{record_id}", status_code=204)
async def archive_clinics(record_id: RecordId, user: CurrentUser, db: SessionDep) -> None:
    await archive(db, CareClinic, record_id, user.id)
