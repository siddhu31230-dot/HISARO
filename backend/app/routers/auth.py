"""Authentication, onboarding, and demo login endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status

from app.schemas import (
    AuthResponse,
    EmailLoginRequest,
    ForgotPasswordRequest,
    OnboardingRequest,
    OtpDemoLoginRequest,
    SignupRequest,
    UserProfile,
)
from app.services import auth
from app.services.rate_limiter import check_auth_rate_limit, get_client_ip

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _enforce_rate_limit(request: Request, action: str = "auth") -> None:
    client_ip = get_client_ip(request)
    key = f"{action}:{client_ip}"
    if not check_auth_rate_limit(key):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "message": "Too many attempts. Please wait a minute before trying again.",
                "code": "RATE_LIMIT_EXCEEDED",
            },
            headers={"Retry-After": "60"},
        )


@router.get("/status")
def auth_status() -> dict:
    """Return non-secret auth & database configuration status."""
    return auth.get_auth_status()


@router.post("/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, request: Request) -> AuthResponse:
    _enforce_rate_limit(request, action="signup")
    try:
        return auth.signup_user(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": str(exc), "code": "EMAIL_EXISTS"},
        ) from exc


@router.post("/login", response_model=AuthResponse)
def login(payload: EmailLoginRequest, request: Request) -> AuthResponse:
    _enforce_rate_limit(request, action="login")
    try:
        return auth.login_with_email(payload)
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"message": str(exc), "code": "INVALID_CREDENTIALS"},
        ) from exc


@router.post("/demo-login", response_model=AuthResponse)
def demo_login() -> AuthResponse:
    return auth.login_demo()


@router.post("/otp-demo-login", response_model=AuthResponse)
def otp_demo_login(payload: OtpDemoLoginRequest, request: Request) -> AuthResponse:
    _enforce_rate_limit(request, action="otp")
    try:
        return auth.login_otp_demo(payload)
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"message": str(exc), "code": "INVALID_OTP"},
        ) from exc


@router.post("/google-demo-login", response_model=AuthResponse)
def google_demo_login() -> AuthResponse:
    return auth.login_google_demo()


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, request: Request) -> dict:
    _enforce_rate_limit(request, action="forgot_password")
    try:
        return auth.reset_password_demo(payload)
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": str(exc), "code": "ACCOUNT_NOT_FOUND"},
        ) from exc


@router.get("/me", response_model=UserProfile)
def me(user_id: int = Depends(auth.get_current_user_id)) -> UserProfile:
    try:
        return auth.get_user_profile(user_id)
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": str(exc), "code": "USER_NOT_FOUND"},
        ) from exc


@router.post("/onboarding", response_model=UserProfile)
def save_onboarding(
    payload: OnboardingRequest,
    user_id: int = Depends(auth.get_current_user_id),
) -> UserProfile:
    try:
        return auth.complete_onboarding(user_id, payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": str(exc), "code": "DUPLICATE_SHOP_PROFILE"},
        ) from exc
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": str(exc), "code": "USER_NOT_FOUND"},
        ) from exc


@router.post("/logout")
def logout(authorization: str | None = Header(default=None)) -> dict:
    return auth.logout_session(authorization)


@router.post("/reset-demo")
def reset_demo(user_id: int = Depends(auth.get_current_user_id)) -> dict:
    try:
        return auth.reset_demo_data(user_id)
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"message": str(exc), "code": "DEMO_ONLY"},
        ) from exc
