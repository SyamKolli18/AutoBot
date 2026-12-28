"""The built dashboard's hashed files: compressed, and cached for good because a changed file gets a new name."""
from __future__ import annotations

from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware


class _Hashed(StaticFiles):
    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["cache-control"] = "public, max-age=31536000, immutable"
        return response


def hashed_files(directory):
    # Only these public files are compressed. API answers stay uncompressed, so their length reveals nothing about secrets.
    return GZipMiddleware(_Hashed(directory=directory), minimum_size=1024, compresslevel=6)
