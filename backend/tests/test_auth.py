import time
import uuid

import jwt

from tests.conftest import PASSWORD, next_phone


async def test_register_returns_token_and_normalized_user(http):
    r = await http.post(
        "/api/v1/auth/register",
        json={
            "name": "  Abhishek  ",
            "phone_number": "98765 43299",
            "password": PASSWORD,
            "confirm_password": PASSWORD,
        },
    )
    assert r.status_code == 201
    body = r.json()
    assert body["access_token"] and body["token_type"] == "bearer"
    assert body["user"]["phone_number"] == "+919876543299"  # E.164
    assert body["user"]["name"] == "Abhishek"
    assert body["user"]["role"] == "user"
    assert body["user"]["phone_number_verified"] is False


async def test_register_rejects_duplicate_number_in_any_format(http, make_user):
    await make_user(phone="+919876500001")
    for variant in ("+91 98765 00001", "09876500001", "9876500001"):
        r = await http.post(
            "/api/v1/auth/register",
            json={"name": "Dup", "phone_number": variant, "password": PASSWORD, "confirm_password": PASSWORD},
        )
        assert r.status_code == 409, variant
        assert r.json()["error"]["code"] == "phone_taken"


async def test_register_validation(http):
    r = await http.post(
        "/api/v1/auth/register",
        json={"name": "Ok Name", "phone_number": "12", "password": "short", "confirm_password": "short"},
    )
    assert r.status_code == 422
    fields = {d["field"] for d in r.json()["error"]["details"]}
    assert {"phone_number", "password"} <= fields
    r = await http.post(
        "/api/v1/auth/register",
        json={
            "name": "Ok Name",
            "phone_number": next_phone(),
            "password": PASSWORD,
            "confirm_password": PASSWORD + "x",
        },
    )
    assert r.status_code == 422 and "do not match" in r.json()["error"]["message"]
    r = await http.post("/api/v1/auth/register", content=b"{not json", headers={"Content-Type": "application/json"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_payload"


async def test_password_is_stored_as_argon2id_hash(make_user, db):
    user = await make_user()
    stored = await db.fetchval("SELECT password_hash FROM users WHERE id = $1", uuid.UUID(user.id))
    assert stored.startswith("$argon2id$")
    assert PASSWORD not in stored


async def test_public_registration_cannot_escalate_role(http):
    r = await http.post(
        "/api/v1/auth/register",
        json={
            "name": "Sneaky",
            "phone_number": next_phone(),
            "password": PASSWORD,
            "confirm_password": PASSWORD,
            "role": "admin",
        },
    )
    assert r.status_code == 201 and r.json()["user"]["role"] == "user"


async def test_login_and_me(http, make_user):
    user = await make_user(phone="+919876500002")
    r = await http.post("/api/v1/auth/login", json={"phone_number": "9876500002", "password": PASSWORD})
    assert r.status_code == 200
    token = r.json()["access_token"]
    me = await http.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200 and me.json()["id"] == user.id


async def test_login_rejects_bad_credentials_identically(http, make_user):
    await make_user(phone="+919876500003")
    wrong = await http.post("/api/v1/auth/login", json={"phone_number": "+919876500003", "password": "nope-nope"})
    unknown = await http.post("/api/v1/auth/login", json={"phone_number": "+919876500004", "password": "nope-nope"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


async def test_login_is_rate_limited(http, make_user):
    await make_user(phone="+919876500005")
    codes = [
        (
            await http.post("/api/v1/auth/login", json={"phone_number": "+919876500005", "password": "bad-password"})
        ).status_code
        for _ in range(11)
    ]
    assert codes[:10] == [401] * 10 and codes[10] == 429


async def test_jwt_validation(http, make_user):
    user = await make_user()
    me = "/api/v1/auth/me"
    assert (await http.get(me)).status_code == 401
    assert (await http.get(me, headers={"Authorization": "Bearer garbage"})).status_code == 401
    tampered = user.token[:-4] + ("AAAA" if not user.token.endswith("AAAA") else "BBBB")
    assert (await http.get(me, headers={"Authorization": f"Bearer {tampered}"})).status_code == 401
    claims = jwt.decode(user.token, options={"verify_signature": False})
    forged = jwt.encode({**claims, "sub": str(uuid.uuid4())}, "not-the-secret", algorithm="HS256")
    assert (await http.get(me, headers={"Authorization": f"Bearer {forged}"})).status_code == 401
    from app.core.config import settings

    expired = jwt.encode({**claims, "exp": int(time.time()) - 10}, settings.JWT_SECRET, algorithm="HS256")
    r = await http.get(me, headers={"Authorization": f"Bearer {expired}"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "token_expired"


async def test_logout_revokes_the_token(http, make_user):
    user = await make_user()
    assert (await http.post("/api/v1/auth/logout", headers=user.headers)).status_code == 204
    r = await http.get("/api/v1/auth/me", headers=user.headers)
    assert r.status_code == 401


async def test_demo_login_only_for_demo_accounts(http, make_user):
    await make_user("Rahul", phone="+919876543211")
    other = await make_user()
    ok = await http.post("/api/v1/auth/demo-login", json={"phone_number": "+919876543211"})
    assert ok.status_code == 200 and ok.json()["user"]["name"] == "Rahul"
    denied = await http.post("/api/v1/auth/demo-login", json={"phone_number": other.phone})
    assert denied.status_code == 403
    config = (await http.get("/api/v1/config")).json()
    assert config["demo_mode"] is True and len(config["demo_accounts"]) == 3


async def test_health(http):
    assert (await http.get("/health")).json() == {"status": "ok"}
    assert (await http.get("/health/ready")).json()["database"] == "ok"
