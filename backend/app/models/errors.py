from typing import Any

from pydantic import BaseModel


class ErrorBody(BaseModel):
    code: str
    message: str
    details: list[Any] = []


class ErrorEnvelope(BaseModel):
    """Uniform shape for every error response: {"error": {code, message, details}}."""

    error: ErrorBody
