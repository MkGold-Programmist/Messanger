import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402

from app import webpush  # noqa: E402


def test_rfc8291_vector():
    """Тестовый вектор RFC 8291, приложение A — шифрование совпадает байт в байт."""
    as_private = ec.derive_private_key(int.from_bytes(webpush.unb64u("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big"), ec.SECP256R1())
    body = webpush.encrypt(
        b"When I grow up, I want to be a watermelon",
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        "BTBZMqHH6r4Tts7J_aSIgg",
        _private=as_private,
        _salt=webpush.unb64u("DGv6ra1nlYgDCS1FRnbzlw"),
    )
    expected = (
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_"
        "yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
    )
    assert webpush.b64u(body) == expected


def test_vapid_roundtrip(monkeypatch):
    private, public = webpush.generate_vapid_keys()
    monkeypatch.setenv("VAPID_PRIVATE_KEY", private)
    webpush.vapid_private_key.cache_clear()
    assert webpush.vapid_public_key() == public
    header = webpush._vapid_header("https://fcm.googleapis.com/fcm/send/abc")
    assert header.startswith("vapid t=") and header.endswith(f"k={public}")
    webpush.vapid_private_key.cache_clear()


def test_invalid_subscription_is_retired():
    from app.webpush import Target, send_one

    assert send_one(Target("https://push.example/example", "B" * 87, "A" * 22), {}) == 410
