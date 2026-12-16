class AppError(Exception):
    """An error that is safe to show to the client."""

    def __init__(self, status_code: int, code: str, message: str, retry_after: int | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.retry_after = retry_after

    def to_dict(self) -> dict:
        return {"success": False, "error": {"code": self.code, "message": self.message}}


def not_found(what: str = "Resource") -> AppError:
    return AppError(404, "not_found", f"{what} not found")


def forbidden(message: str = "You do not have permission to do that", code: str = "forbidden") -> AppError:
    return AppError(403, code, message)
