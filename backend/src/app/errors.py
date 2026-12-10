from collections.abc import Mapping
from enum import StrEnum
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel


class ErrorCode(StrEnum):
    """Коды ошибок API. Текст для пользователя подбирает фронтенд по коду."""

    CARE_ARCHIVED = "care_archived"
    CARE_ITEM_IMMUTABLE = "care_item_immutable"
    FILE_UPLOAD_CLOSED = "file_upload_closed"
    FILE_CHANGED = "file_changed"
    FILE_QUOTA = "file_quota"
    FILE_STORAGE_UNAVAILABLE = "file_storage_unavailable"
    FILE_INCOMPLETE = "file_incomplete"
    FILE_INVALID = "file_invalid"
    IMAGING_UNSUPPORTED = "imaging_unsupported"
    FILE_RANGE = "file_range"
    NOT_AUTHENTICATED = "not_authenticated"
    FORBIDDEN = "forbidden"
    NOT_FOUND = "not_found"
    INVALID_CREDENTIALS = "invalid_credentials"
    TOO_MANY_ATTEMPTS = "too_many_attempts"
    INVITE_INVALID = "invite_invalid"
    RESET_INVALID = "reset_invalid"
    EMAIL_TAKEN = "email_taken"
    WRONG_PASSWORD = "wrong_password"  # noqa: S105
    INVALID_RECIPE = "invalid_recipe"
    PRODUCT_NOT_FOUND = "product_not_found"
    MEAL_NOT_FOUND = "meal_not_found"
    METRIC_NOT_FOUND = "metric_not_found"
    LAB_ANALYTE_NOT_FOUND = "lab_analyte_not_found"
    LAB_VALUE_TAKEN = "lab_value_taken"
    PORTION_NOT_FOUND = "portion_not_found"
    AMOUNT_OUT_OF_RANGE = "amount_out_of_range"
    BARCODE_TAKEN = "barcode_taken"
    INVALID_WORKOUT_GROUP = "invalid_workout_group"
    WORKOUT_ACTIVE = "workout_active"
    WORKOUT_FINISHED = "workout_finished"
    INVALID_WORKOUT_SET = "invalid_workout_set"
    INVALID_WORKOUT_REPEAT = "invalid_workout_repeat"
    WORKOUT_SOURCE_CHANGED = "workout_source_changed"


class ErrorResponse(BaseModel):
    detail: ErrorCode


class ApiError(HTTPException):
    def __init__(
        self, status_code: int, code: ErrorCode, headers: Mapping[str, str] | None = None
    ) -> None:
        super().__init__(status_code, code.value, dict(headers) if headers else None)


def error_responses(*status_codes: int) -> dict[int | str, dict[str, Any]]:
    """Описание ошибочных ответов для OpenAPI — из него фронтенд получает типы кодов."""
    return {status_code: {"model": ErrorResponse} for status_code in status_codes}
