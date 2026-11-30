"""HISARO FastAPI application entrypoint."""

from __future__ import annotations

import logging
import os
import sqlite3
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.database import get_readonly_connection, init_db
from app.routers import (
    auth,
    customers,
    dashboard,
    expenses,
    inventory,
    notifications,
    reports,
    settings,
    suppliers,
    transactions,
    voice,
    voice_validation,
)

logger = logging.getLogger("hisaro")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


is_prod = os.environ.get("HISARO_ENV", "").lower() == "production"

app = FastAPI(
    title="HISARO API",
    description="Your Business. Your Voice. Voice-first AI bookkeeping assistant API for Indian kirana stores.",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None if is_prod else "/docs",
    redoc_url=None if is_prod else "/redoc",
    openapi_url=None if is_prod else "/openapi.json",
)

raw_origins = os.environ.get(
    "HISARO_CORS_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://localhost:8080",
)
allowed_origins = [o.strip() for o in raw_origins.split(",") if o.strip()]

cors_kwargs = {
    "allow_credentials": True,
    "allow_methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    "allow_headers": ["*"],
}

if not is_prod:
    # Allow all local network IPs and tunnel origins in dev / evaluation mode
    cors_kwargs["allow_origin_regex"] = r"^https?://.*"
else:
    cors_kwargs["allow_origins"] = allowed_origins

app.add_middleware(
    CORSMiddleware,
    **cors_kwargs,
)


@app.middleware("http")
async def add_security_headers_middleware(request: Request, call_next):
    """Enforce strict HTTP security headers on all responses."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; "
        "font-src 'self' data:; "
        "connect-src 'self' http: https: ws: wss:;"
    )
    response.headers["Permissions-Policy"] = "microphone=(self), camera=(), geolocation=()"
    if request.url.scheme == "https" or os.environ.get("HISARO_ENFORCE_HTTPS", "").lower() in ("true", "1", "yes"):
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


@app.exception_handler(sqlite3.Error)
async def sqlite_exception_handler(_: Request, exc: sqlite3.Error) -> JSONResponse:
    logger.exception("Database error encountered: %s", exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": {
                "message": "A database error occurred while processing your request.",
                "code": "DATABASE_ERROR",
            }
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error encountered: %s", exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": {
                "message": "An unexpected server error occurred. Please try again.",
                "code": "INTERNAL_ERROR",
            }
        },
    )


@app.get("/api/health", tags=["Health"])
def health_check() -> dict:
    with get_readonly_connection() as conn:
        conn.execute("SELECT 1").fetchone()
    return {"status": "ok", "service": "hisaro-backend"}


app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(customers.router)
app.include_router(transactions.router)
app.include_router(inventory.router)
app.include_router(expenses.router)
app.include_router(suppliers.router)
app.include_router(notifications.router)
app.include_router(voice.router)
app.include_router(voice_validation.router)
app.include_router(reports.router)
app.include_router(settings.router)
