import pytest

from app.config import Settings


@pytest.mark.parametrize("secret", ["", "short", "dev-secret-change-me-please-0123456789"])
def test_deployment_requires_private_key(monkeypatch, secret):
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.setenv("SECRET_KEY", secret)
    with pytest.raises(ValueError, match="SECRET_KEY"):
        Settings(database_url="postgresql+psycopg://localhost/test")
    monkeypatch.setenv("VERCEL", "1")
    with pytest.raises(ValueError, match="SECRET_KEY"):
        Settings(database_url="sqlite://")
    assert Settings(secret_key="x" * 32).secret_key == "x" * 32
