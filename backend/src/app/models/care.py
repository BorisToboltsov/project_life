"""Personal care directories and prescription sheets (ADR 0024)."""

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class CareRecord(Base):
    __abstract__ = True

    id: Mapped[UUID] = mapped_column(primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    archived_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class CareDoctor(CareRecord):
    __tablename__ = "care_doctors"
    __table_args__ = (UniqueConstraint("id", "user_id"),)

    name: Mapped[str] = mapped_column(String(120))
    specialty: Mapped[str | None] = mapped_column(String(120))
    contact: Mapped[str | None] = mapped_column(String(300))
    note: Mapped[str | None] = mapped_column(String(2000))


class CareClinic(CareRecord):
    __tablename__ = "care_clinics"
    __table_args__ = (UniqueConstraint("id", "user_id"),)

    name: Mapped[str] = mapped_column(String(120))
    address: Mapped[str | None] = mapped_column(String(300))
    contact: Mapped[str | None] = mapped_column(String(300))
    timezone: Mapped[str | None] = mapped_column(String(100))
    note: Mapped[str | None] = mapped_column(String(2000))


class CarePrescription(CareRecord):
    __tablename__ = "care_prescriptions"
    __table_args__ = (
        UniqueConstraint("id", "user_id"),
        ForeignKeyConstraint(["doctor_id", "user_id"], ["care_doctors.id", "care_doctors.user_id"]),
        ForeignKeyConstraint(["clinic_id", "user_id"], ["care_clinics.id", "care_clinics.user_id"]),
        Index("ix_care_prescriptions_user_date", "user_id", "local_date"),
    )

    title: Mapped[str] = mapped_column(String(120))
    local_date: Mapped[date]
    doctor_id: Mapped[UUID | None]
    clinic_id: Mapped[UUID | None]
    doctor_snapshot: Mapped[dict[str, str | None] | None] = mapped_column(JSONB)
    clinic_snapshot: Mapped[dict[str, str | None] | None] = mapped_column(JSONB)
    note: Mapped[str | None] = mapped_column(String(2000))


class CareItem(CareRecord):
    __tablename__ = "care_items"
    __table_args__ = (
        UniqueConstraint("id", "user_id"),
        ForeignKeyConstraint(
            ["prescription_id", "user_id"], ["care_prescriptions.id", "care_prescriptions.user_id"]
        ),
        CheckConstraint("kind IN ('medication','lab','procedure','visit')", name="kind"),
        CheckConstraint(
            "kind = 'medication' OR (medication_form IS NULL AND strength IS NULL)",
            name="medication_fields",
        ),
    )

    prescription_id: Mapped[UUID | None] = mapped_column(index=True)
    kind: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(120))
    instructions: Mapped[str | None] = mapped_column(String(2000))
    medication_form: Mapped[str | None] = mapped_column(String(120))
    strength: Mapped[str | None] = mapped_column(String(120))
