import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

_TMP_DIR = tempfile.TemporaryDirectory()
os.environ["PARK_DB_PATH"] = os.path.join(_TMP_DIR.name, "test_phase8.db")
os.environ["PARK_AUTH_SECRET"] = "test-secret-key-for-phase8-suite-only"

from fastapi.testclient import TestClient  # noqa: E402
from backend.database import SessionLocal  # noqa: E402
from backend.main import app  # noqa: E402
from backend.models import Booking, User  # noqa: E402


class Phase8RecommendationsTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()

        r_drv = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase8 Driver",
                "email": "p8_driver@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv.status_code == 201, r_drv.text
        cls.driver_id = r_drv.json()["user"]["id"]
        cls.driver_headers = {"Authorization": f"Bearer {r_drv.json()['access_token']}"}

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client_cm.__exit__(None, None, None)
        _TMP_DIR.cleanup()

    def _future_date_time(self, hours_ahead: int = 4) -> tuple[str, str]:
        dt = (datetime.now() + timedelta(hours=hours_ahead)).replace(minute=0, second=0, microsecond=0)
        return dt.strftime("%Y-%m-%d"), dt.strftime("%H:%M")

    def test_01_anonymous_explainable_comparisons_and_demand(self) -> None:
        arr_date, arr_time = self._future_date_time(5)
        res = self.client.get(
            "/api/discover",
            params={
                "destination": "Pari Chowk",
                "arrival_date": arr_date,
                "arrival_time": arr_time,
                "vehicle_type": "car",
                "max_walking_distance_m": 3000,
                "duration_minutes": 120,
                "preference": "best_match",
            },
        )
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertGreaterEqual(body["total_results"], 2)

        summary = body.get("recommendation_summary")
        self.assertIsNotNone(summary)
        self.assertFalse(summary["personalized_for_user"])
        self.assertIsNotNone(summary["top_recommended_lot_id"])
        self.assertIsNotNone(summary["best_value_lot_id"])
        self.assertIsNotNone(summary["nearest_lot_id"])
        self.assertIsNotNone(summary["median_estimated_cost_inr"])

        results = body["results"]
        # First result should be the top pick on default preference sort
        self.assertEqual(results[0]["id"], summary["top_recommended_lot_id"])
        self.assertEqual(results[0]["recommendation"]["badge"], "Top AI Pick")

        cheapest_flags = [r for r in results if r["is_cheapest"]]
        nearest_flags = [r for r in results if r["is_nearest"]]
        self.assertGreaterEqual(len(cheapest_flags), 1)
        self.assertGreaterEqual(len(nearest_flags), 1)

        for item in results:
            rec = item["recommendation"]
            self.assertIsNotNone(rec)
            self.assertGreaterEqual(rec["overall_score_pct"], 0.0)
            self.assertLessEqual(rec["overall_score_pct"], 100.0)
            self.assertEqual(rec["personalization_score"], 0.0)
            self.assertGreaterEqual(len(rec["reasons"]), 1)
            self.assertIn(item["demand_level"], {"low", "moderate", "high", "surging", "unknown"})
            self.assertIn(item["occupancy_trend"], {"filling_fast", "steady", "easing", "unknown"})
            self.assertIsNotNone(item["price_vs_median_inr"])
            self.assertIsNotNone(item["distance_vs_nearest_m"])

    def test_02_sorting_invariants_across_preferences(self) -> None:
        arr_date, arr_time = self._future_date_time(6)
        r_near = self.client.get(
            "/api/discover",
            params={
                "destination": "Alpha 1 Commercial Belt",
                "arrival_date": arr_date,
                "arrival_time": arr_time,
                "max_walking_distance_m": 3000,
                "preference": "nearest",
            },
        )
        self.assertEqual(r_near.status_code, 200)
        near_items = r_near.json()["results"]
        self.assertGreaterEqual(len(near_items), 2)
        self.assertTrue(near_items[0]["is_nearest"])
        dists = [i["distance_m"] for i in near_items]
        self.assertEqual(dists, sorted(dists))

        r_cheap = self.client.get(
            "/api/discover",
            params={
                "destination": "Alpha 1 Commercial Belt",
                "arrival_date": arr_date,
                "arrival_time": arr_time,
                "max_walking_distance_m": 3000,
                "preference": "cheapest",
            },
        )
        self.assertEqual(r_cheap.status_code, 200)
        cheap_items = r_cheap.json()["results"]
        self.assertTrue(cheap_items[0]["is_cheapest"])
        costs = [i["estimated_total_cost"] for i in cheap_items]
        self.assertEqual(costs, sorted(costs))

    def test_03_personalized_recommendations_and_member_discount(self) -> None:
        arr_date, arr_time = self._future_date_time(7)
        # First get a candidate lot ID from Pari Chowk
        base_res = self.client.get(
            "/api/discover",
            params={
                "destination": "Pari Chowk",
                "arrival_date": arr_date,
                "arrival_time": arr_time,
                "max_walking_distance_m": 3000,
            },
        )
        self.assertEqual(base_res.status_code, 200)
        lots = base_res.json()["results"]
        self.assertGreaterEqual(len(lots), 2)
        target_lot = lots[-1]  # Pick a non-first lot to build repeat history on

        # Upgrade user to Gold (10% discount) and record 2 completed bookings at target_lot
        db = SessionLocal()
        try:
            u = db.query(User).filter(User.id == self.driver_id).first()
            u.membership_tier = "gold"
            now = datetime.now()
            for idx in range(2):
                st = now - timedelta(days=idx + 1)
                en = st + timedelta(hours=2)
                db.add(
                    Booking(
                        booking_reference=f"PP-P8-{idx}",
                        user_id=self.driver_id,
                        lot_id=target_lot["id"],
                        vehicle_type="car",
                        spaces_reserved=1,
                        start_time=st,
                        end_time=en,
                        duration_minutes=120,
                        price_per_hour_snapshot=target_lot["price_per_hour"],
                        base_parking_amount_inr=target_lot["estimated_total_cost"],
                        membership_tier_snapshot="gold",
                        membership_discount_pct=10.0,
                        membership_discount_inr=round(target_lot["estimated_total_cost"] * 0.1, 2),
                        parking_amount_inr=round(target_lot["estimated_total_cost"] * 0.9, 2),
                        convenience_fee_inr=10.0,
                        total_amount_inr=round(target_lot["estimated_total_cost"] * 0.9 + 10.0, 2),
                        status="completed",
                    )
                )
            db.commit()
        finally:
            db.close()

        auth_res = self.client.get(
            "/api/discover",
            headers=self.driver_headers,
            params={
                "destination": "Pari Chowk",
                "arrival_date": arr_date,
                "arrival_time": arr_time,
                "max_walking_distance_m": 3000,
            },
        )
        self.assertEqual(auth_res.status_code, 200, auth_res.text)
        auth_body = auth_res.json()
        summary = auth_body["recommendation_summary"]
        self.assertTrue(summary["personalized_for_user"])
        self.assertEqual(summary["driver_tier"], "gold")
        self.assertEqual(summary["member_discount_pct"], 10.0)

        matched_target = next(r for r in auth_body["results"] if r["id"] == target_lot["id"])
        self.assertEqual(matched_target["member_discount_pct"], 10.0)
        self.assertAlmostEqual(
            matched_target["member_estimated_total_cost"],
            round(matched_target["estimated_total_cost"] * 0.9, 2),
            places=2,
        )
        self.assertGreater(matched_target["recommendation"]["personalization_score"], 0.0)
        joined_reasons = " ".join(matched_target["recommendation"]["reasons"]).lower()
        self.assertIn("2x previously", joined_reasons)


if __name__ == "__main__":
    unittest.main()
