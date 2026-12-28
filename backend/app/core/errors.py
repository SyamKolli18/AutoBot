from __future__ import annotations


class AppError(Exception):
    """An error that is safe to show to the owner."""

    def __init__(self, message: str, status: int = 400, code: str = "bad_request", details: object = None):
        super().__init__(message)
        self.message, self.status, self.code, self.details = message, status, code, details


def not_found(what: str) -> AppError:
    return AppError(f"{what} was not found.", 404, "not_found")
