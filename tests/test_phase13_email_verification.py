import hashlib
import json
import os
import re
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

_TMP_DIR = tempfile.TemporaryDirectory()
_TEST_DB_PATH = os.path.join(_TMP_DIR.name, "test_phase13.db")
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH}"
os.environ["PARK_DB_PATH"] = _TEST_DB_PATH
os.environ["PARK_AUTH_SECRET"] = "test-secret-key-for-phase13-suite-only"
os.environ["ENVIRONMENT"] = "development"
os.environ["NODE_ENV"] = "development"
os.environ["PARK_ENV"] = "development"
os.environ["K_SERVICE"] = ""
os.environ["PARK_ADMIN_EMAIL"] = "p13_py_admin@parkpulse.test"
os.environ["PARK_ADMIN_PASSWORD"] = "AdminStrongPass99!"

from fastapi.testclient import TestClient  # noqa: E402
from backend.database import SessionLocal  # noqa: E402
from backend.main import app  # noqa: E402
from backend.models import EmailVerificationToken  # noqa: E402
from backend.security import rate_limiter  # noqa: E402


def _future_window(hours_ahead: int = 4, duration_hours: int = 2) -> tuple[str, str]:
    start = (datetime.now() + timedelta(hours=hours_ahead)).replace(minute=0, second=0, microsecond=0)
    end = start + timedelta(hours=duration_hours)
    return start.strftime("%Y-%m-%dT%H:%M:%S"), end.strftime("%Y-%m-%dT%H:%M:%S")


class Phase13EmailVerificationTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        rate_limiter.reset()
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client_cm.__exit__(None, None, None)
        _TMP_DIR.cleanup()

    def test_01_unconfigured_smtp_reports_failure_and_blocks_unverified_actions(self) -> None:
        with patch.dict(
            os.environ,
            {
                "SMTP_HOST": "",
                "SMTP_USER": "",
                "SMTP_PASSWORD": "",
                "PARK_EMAIL_OUTBOX_DIR": "",
            },
        ):
            r_drv = self.client.post(
                "/api/auth/register",
                json={
                    "name": "Py Unverified Driver",
                    "email": "p13_py_unconf_drv@example.com",
                    "password": "Password123!",
                    "role": "driver",
                },
            )
            self.assertEqual(r_drv.status_code, 201, r_drv.text)
            drv_auth = r_drv.json()
            self.assertFalse(drv_auth["user"]["email_verified"])
            self.assertIsNone(drv_auth["user"]["email_verified_at"])
            self.assertFalse(drv_auth["verification_email_sent"])
            self.assertIn("SMTP_HOST", drv_auth["verification_delivery_error"])

            r_own = self.client.post(
                "/api/auth/register",
                json={
                    "name": "Py Unverified Owner",
                    "email": "p13_py_unconf_own@example.com",
                    "password": "Password123!",
                    "role": "owner",
                },
            )
            self.assertEqual(r_own.status_code, 201, r_own.text)
            own_auth = r_own.json()
            self.assertFalse(own_auth["user"]["email_verified"])
            self.assertFalse(own_auth["verification_email_sent"])

            # Verify token hash is stored securely (64 hex chars, never plaintext)
            with SessionLocal() as db:
                rows = db.query(EmailVerificationToken).all()
                self.assertGreaterEqual(len(rows), 2)
                for row in rows:
                    self.assertRegex(row.token_hash, r"^[0-9a-f]{64}$")
                    self.assertIsNone(row.used_at)

            drv_headers = {"Authorization": f"Bearer {drv_auth['access_token']}"}
            own_headers = {"Authorization": f"Bearer {own_auth['access_token']}"}

            st, en = _future_window(5, 2)
            hold_blocked = self.client.post(
                "/api/bookings/hold",
                headers=drv_headers,
                json={
                    "lot_id": 1,
                    "start_time": st,
                    "end_time": en,
                    "vehicle_type": "car",
                    "spaces_reserved": 1,
                },
            )
            self.assertEqual(hold_blocked.status_code, 403)

            order_blocked = self.client.post(
                "/api/payments/razorpay/order",
                headers=drv_headers,
                json={"booking_id": 1},
            )
            self.assertEqual(order_blocked.status_code, 403)

            fac_blocked = self.client.post(
                "/api/owner/facilities",
                headers=own_headers,
                json={
                    "name": "Py Blocked Plaza",
                    "address": "Alpha 1, Greater Noida",
                    "area": "Alpha 1",
                    "lot_type": "office",
                    "latitude": 28.4744,
                    "longitude": 77.5039,
                    "capacity": 20,
                    "bookable_capacity": 10,
                    "price_per_hour": 50,
                    "supported_vehicles": "both",
                    "opening_time": "00:00",
                    "closing_time": "24:00",
                    "is_24_hours": True,
                    "is_active": True,
                },
            )
            self.assertEqual(fac_blocked.status_code, 403)

    def test_02_smtp_delivery_single_use_expiry_resend_and_unlocked_flows(self) -> None:
        sent_messages = []

        class _FakeSMTP:
            def __init__(self, host, port, timeout=12):
                self.host = host
                self.port = port

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def starttls(self, context=None):
                return None

            def login(self, user, password):
                return None

            def send_message(self, msg):
                sent_messages.append(msg.as_string())

        with patch.dict(
            os.environ,
            {
                "SMTP_HOST": "smtp.example.test",
                "SMTP_PORT": "587",
                "SMTP_USER": "mailer@example.test",
                "SMTP_PASSWORD": "app-password",
                "SMTP_FROM_EMAIL": "verify@parkpulse.test",
                "APP_URL": "https://parkpulse.example.com",
            },
        ), patch("backend.email_service.smtplib.SMTP", _FakeSMTP):
            r_drv = self.client.post(
                "/api/auth/register",
                json={
                    "name": "Py SMTP Driver",
                    "email": "p13_py_smtp_drv@example.com",
                    "password": "Password123!",
                    "role": "driver",
                },
            )
            self.assertEqual(r_drv.status_code, 201, r_drv.text)
            drv_auth = r_drv.json()
            self.assertTrue(drv_auth["verification_email_sent"])
            self.assertIsNone(drv_auth["verification_delivery_error"])

            r_own = self.client.post(
                "/api/auth/register",
                json={
                    "name": "Py SMTP Owner",
                    "email": "p13_py_smtp_own@example.com",
                    "password": "Password123!",
                    "role": "owner",
                },
            )
            self.assertEqual(r_own.status_code, 201, r_own.text)
            own_auth = r_own.json()
            self.assertTrue(own_auth["verification_email_sent"])

            def extract_token(raw_email: str) -> str:
                unfolded = raw_email.replace("=\n", "").replace("=3D", "=")
                m = re.search(r"https://parkpulse\.example\.com/verify-email\?token=([A-Za-z0-9_-]+)", unfolded)
                self.assertIsNotNone(m)
                return m.group(1)

            initial_drv_token = extract_token(sent_messages[0])
            initial_own_token = extract_token(sent_messages[1])
            drv_headers = {"Authorization": f"Bearer {drv_auth['access_token']}"}
            own_headers = {"Authorization": f"Bearer {own_auth['access_token']}"}

            # Resend invalidates previous unused token
            resend_res = self.client.post("/api/auth/resend-verification", headers=drv_headers, json={})
            self.assertEqual(resend_res.status_code, 200)
            self.assertTrue(resend_res.json()["sent"])
            new_drv_token = extract_token(sent_messages[2])
            self.assertNotEqual(new_drv_token, initial_drv_token)

            old_res = self.client.post("/api/auth/verify-email", json={"token": initial_drv_token})
            self.assertEqual(old_res.status_code, 409)

            ver_drv = self.client.post("/api/auth/verify-email", json={"token": new_drv_token})
            self.assertEqual(ver_drv.status_code, 200, ver_drv.text)
            self.assertTrue(ver_drv.json()["verified"])
            self.assertTrue(ver_drv.json()["user"]["email_verified"])
            self.assertIsNotNone(ver_drv.json()["user"]["email_verified_at"])

            # Single-use replay rejected with 409
            replay_drv = self.client.post("/api/auth/verify-email", json={"token": new_drv_token})
            self.assertEqual(replay_drv.status_code, 409)

            # Expire owner's initial token -> 400
            own_hash = hashlib.sha256(initial_own_token.encode("utf-8")).hexdigest()
            with SessionLocal() as db:
                row = db.query(EmailVerificationToken).filter(EmailVerificationToken.token_hash == own_hash).first()
                self.assertIsNotNone(row)
                row.expires_at = datetime.utcnow() - timedelta(minutes=5)
                db.commit()

            exp_res = self.client.get(f"/api/auth/verify-email?token={initial_own_token}")
            self.assertEqual(exp_res.status_code, 400)

            # Unauthenticated resend for owner issues fresh token
            anon_resend = self.client.post(
                "/api/auth/resend-verification",
                json={"email": "p13_py_smtp_own@example.com"},
            )
            self.assertEqual(anon_resend.status_code, 200)
            self.assertTrue(anon_resend.json()["sent"])
            fresh_own_token = extract_token(sent_messages[3])

            ver_own = self.client.get(f"/api/auth/verify-email?token={fresh_own_token}")
            self.assertEqual(ver_own.status_code, 200)
            self.assertTrue(ver_own.json()["user"]["email_verified"])

            # Verified owner & driver complete facility + hold + pay
            fac = self.client.post(
                "/api/owner/facilities",
                headers=own_headers,
                json={
                    "name": "Py Verified Plaza",
                    "address": "Alpha 1, Greater Noida",
                    "area": "Alpha 1",
                    "lot_type": "office",
                    "latitude": 28.4744,
                    "longitude": 77.5039,
                    "capacity": 20,
                    "bookable_capacity": 10,
                    "price_per_hour": 50,
                    "supported_vehicles": "both",
                    "opening_time": "00:00",
                    "closing_time": "24:00",
                    "is_24_hours": True,
                    "is_active": True,
                },
            )
            self.assertEqual(fac.status_code, 201, fac.text)
            lot_id = fac.json()["id"]

            st, en = _future_window(4, 2)
            hold = self.client.post(
                "/api/bookings/hold",
                headers=drv_headers,
                json={
                    "lot_id": lot_id,
                    "start_time": st,
                    "end_time": en,
                    "vehicle_type": "car",
                    "spaces_reserved": 1,
                },
            )
            self.assertEqual(hold.status_code, 201, hold.text)
            pay = self.client.post(
                f"/api/bookings/{hold.json()['id']}/pay",
                headers=drv_headers,
                json={"payment_method": "test_upi", "simulate_outcome": "success"},
            )
            self.assertEqual(pay.status_code, 200, pay.text)
            self.assertEqual(pay.json()["status"], "confirmed")

            # Admin user table includes email_verified status
            adm_login = self.client.post(
                "/api/auth/login",
                json={"email": "p13_py_admin@parkpulse.test", "password": "AdminStrongPass99!"},
            )
            self.assertEqual(adm_login.status_code, 200)
            adm_headers = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}
            adm_users = self.client.get("/api/admin/users", headers=adm_headers)
            self.assertEqual(adm_users.status_code, 200)
            rows = {u["email"]: u for u in adm_users.json()}
            self.assertTrue(rows["p13_py_smtp_drv@example.com"]["email_verified"])
            self.assertTrue(rows["p13_py_smtp_own@example.com"]["email_verified"])

    def test_03_outbox_capture_non_prod_only(self) -> None:
        outbox_dir = Path(_TMP_DIR.name) / "py_outbox"
        with patch.dict(
            os.environ,
            {
                "ENVIRONMENT": "development",
                "SMTP_HOST": "",
                "PARK_EMAIL_OUTBOX_DIR": str(outbox_dir),
            },
        ):
            r_reg = self.client.post(
                "/api/auth/register",
                json={
                    "name": "Py Outbox Driver",
                    "email": "p13_py_outbox@example.com",
                    "password": "Password123!",
                    "role": "driver",
                },
            )
            self.assertEqual(r_reg.status_code, 201)
            self.assertTrue(r_reg.json()["verification_email_sent"])
            files = sorted(outbox_dir.glob("verify_*.json"))
            self.assertEqual(len(files), 1)
            payload = json.loads(files[0].read_text(encoding="utf-8"))
            self.assertEqual(payload["to"], "p13_py_outbox@example.com")
            ver = self.client.post("/api/auth/verify-email", json={"token": payload["token"]})
            self.assertEqual(ver.status_code, 200)
            self.assertTrue(ver.json()["user"]["email_verified"])

        with patch.dict(
            os.environ,
            {
                "ENVIRONMENT": "production",
                "SMTP_HOST": "",
                "PARK_EMAIL_OUTBOX_DIR": str(outbox_dir),
            },
        ):
            r_prod = self.client.post(
                "/api/auth/register",
                json={
                    "name": "Py Prod Unconf",
                    "email": "p13_py_prod@example.com",
                    "password": "Password123!",
                    "role": "driver",
                },
            )
            self.assertEqual(r_prod.status_code, 201)
            self.assertFalse(r_prod.json()["verification_email_sent"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
