"""Online care record contracts; schedules follow in 0.14.1."""

from datetime import date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator, model_validator

from app.schemas import RecordId

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
Contact = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class CareIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    archived: bool = False


class DoctorIn(CareIn):
    name: Name
    specialty: Short | None = None
    contact: Contact | None = None
    note: Note | None = None


class ClinicIn(CareIn):
    name: Name
    address: Contact | None = None
    contact: Contact | None = None
    timezone: Annotated[str, StringConstraints(max_length=100)] | None = None
    note: Note | None = None

    @field_validator("timezone")
    @classmethod
    def valid_zone(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                ZoneInfo(value)
            except ZoneInfoNotFoundError, ValueError:
                raise ValueError("unknown timezone") from None
        return value


class PrescriptionIn(CareIn):
    title: Name
    local_date: date
    doctor_id: RecordId | None = None
    clinic_id: RecordId | None = None
    note: Note | None = None


class CareItemIn(CareIn):
    prescription_id: RecordId | None = None
    kind: Literal["medication", "lab", "procedure", "visit"]
    title: Name
    instructions: Note | None = None
    medication_form: Short | None = None
    strength: Short | None = None

    @model_validator(mode="after")
    def medication_only(self) -> Self:
        if self.kind != "medication" and (
            self.medication_form is not None or self.strength is not None
        ):
            raise ValueError("medication fields require medication kind")
        return self


class CareOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


class DoctorOut(CareOut):
    name: str
    specialty: str | None
    contact: str | None
    note: str | None


class ClinicOut(CareOut):
    name: str
    address: str | None
    contact: str | None
    timezone: str | None
    note: str | None


class PrescriptionOut(CareOut):
    title: str
    local_date: date
    doctor_id: UUID | None
    clinic_id: UUID | None
    doctor_snapshot: dict[str, str | None] | None
    clinic_snapshot: dict[str, str | None] | None
    note: str | None


class CareItemOut(CareOut):
    prescription_id: UUID | None
    kind: Literal["medication", "lab", "procedure", "visit"]
    title: str
    instructions: str | None
    medication_form: str | None
    strength: str | None
