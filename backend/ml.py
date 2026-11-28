import json
import math
import pickle
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from sqlalchemy import desc, func
from sqlalchemy.orm import Session

from backend.database import DATA_DIR
from backend.models import (
    HistoricalOccupancy,
    ModelMetric,
    OccupancyRecord,
    ParkingFloor,
    ParkingLot,
    ParkingZone,
    Prediction,
    ZoneHistoricalOccupancy,
)

EVALUATION_NOTICE = (
    "Evaluated on simulated historical parking data. Predictions may differ from actual availability."
)
MODEL_VERSION = "lgbm-v1.0"
MIN_LOT_HISTORY_ROWS = 96  # At least 24 hours of 15-min intervals required for meaningful prediction
MIN_ZONE_HISTORY_ROWS = 48  # Minimum real zone telemetry samples required before surfacing zone forecast
FEATURE_COLS = [
    "lot_id",
    "capacity",
    "hour",
    "minute_bin",
    "day_of_week",
    "is_weekend",
    "month",
    "hour_sin",
    "hour_cos",
    "dow_sin",
    "dow_cos",
    "lag_15m",
    "lag_1h",
    "lag_24h",
    "lag_7d",
    "roll_mean_1h",
    "roll_mean_24h",
]
ARTIFACT_JSON = DATA_DIR / "ml_dashboard_snapshot.json"
MODEL_BUNDLE_PATH = DATA_DIR / "lgbm_bundle.pkl"
_MODEL_LOCK = threading.Lock()


@dataclass
class TrainedArtifacts:
    point_model: lgb.LGBMRegressor
    lower_model: lgb.LGBMRegressor
    upper_model: lgb.LGBMRegressor
    baseline_slot_map: dict[tuple[int, int, int, int], float]
    baseline_lot_hour_map: dict[tuple[int, int], float]
    baseline_lot_mean_map: dict[int, float]
    global_train_mean: float
    model_beats_baseline: bool
    metrics: dict
    lot_test_series: dict[int, list[dict]]
    lot_daily_pattern: dict[int, list[dict]]
    lot_row_counts: dict[int, int]
    latest_data_timestamp: Optional[datetime]
    dataset_source: str
    raw_total_count: int = 0


_CACHED_ARTIFACTS: Optional[TrainedArtifacts] = None


def inspect_historical_dataset(db: Session) -> dict:
    """Compute a complete data-quality report over historical_occupancy."""
    rows = db.query(HistoricalOccupancy).order_by(
        HistoricalOccupancy.lot_id.asc(),
        HistoricalOccupancy.timestamp.asc(),
    ).all()
    lots_count = db.query(ParkingLot).count()

    if not rows:
        return {
            "total_records": 0,
            "lots_present": 0,
            "expected_lots": lots_count,
            "min_records_per_lot": 0,
            "max_records_per_lot": 0,
            "missing_values_count": 0,
            "duplicate_records_count": 0,
            "earliest_timestamp": None,
            "latest_timestamp": None,
            "span_days": 0.0,
            "source_types": {},
            "sufficient_for_training": False,
        }

    df = pd.DataFrame(
        [
            {
                "lot_id": r.lot_id,
                "timestamp": r.timestamp,
                "occupied_slots": r.occupied_slots,
                "capacity": r.capacity,
                "occupancy_rate": r.occupancy_rate,
                "source_type": r.source_type,
            }
            for r in rows
        ]
    )
    df["timestamp"] = pd.to_datetime(df["timestamp"])
    counts = df.groupby("lot_id").size()
    min_ts = df["timestamp"].min()
    max_ts = df["timestamp"].max()
    span_days = round((max_ts - min_ts).total_seconds() / 86400.0, 2)
    dup_count = int(df.duplicated(subset=["lot_id", "timestamp", "source_type"]).sum())
    missing_count = int(df.isna().sum().sum())

    rate_valid = ((df["occupancy_rate"] >= 0.0) & (df["occupancy_rate"] <= 1.0)).all()
    slots_valid = ((df["occupied_slots"] >= 0) & (df["occupied_slots"] <= df["capacity"])).all()

    return {
        "total_records": int(len(df)),
        "lots_present": int(df["lot_id"].nunique()),
        "expected_lots": int(lots_count),
        "min_records_per_lot": int(counts.min()),
        "max_records_per_lot": int(counts.max()),
        "records_per_lot": {str(int(k)): int(v) for k, v in counts.items()},
        "missing_values_count": missing_count,
        "duplicate_records_count": dup_count,
        "earliest_timestamp": min_ts.isoformat(),
        "latest_timestamp": max_ts.isoformat(),
        "span_days": span_days,
        "source_types": {str(k): int(v) for k, v in df["source_type"].value_counts().items()},
        "occupancy_rate_mean": round(float(df["occupancy_rate"].mean()), 4),
        "occupancy_rate_std": round(float(df["occupancy_rate"].std()), 4),
        "occupancy_rate_min": round(float(df["occupancy_rate"].min()), 4),
        "occupancy_rate_p25": round(float(df["occupancy_rate"].quantile(0.25)), 4),
        "occupancy_rate_median": round(float(df["occupancy_rate"].median()), 4),
        "occupancy_rate_p75": round(float(df["occupancy_rate"].quantile(0.75)), 4),
        "occupancy_rate_max": round(float(df["occupancy_rate"].max()), 4),
        "data_consistent": bool(rate_valid and slots_valid and missing_count == 0 and dup_count == 0),
        "sufficient_for_training": len(df) >= 2000 and int(counts.min()) >= 672,
    }


def _engineer_features(df: pd.DataFrame) -> pd.DataFrame:
    work = df.sort_values(["lot_id", "timestamp"]).copy()
    work["timestamp"] = pd.to_datetime(work["timestamp"])

    work["hour"] = work["timestamp"].dt.hour.astype(int)
    work["minute_bin"] = ((work["timestamp"].dt.minute // 15) * 15).astype(int)
    work["day_of_week"] = work["timestamp"].dt.dayofweek.astype(int)
    work["is_weekend"] = work["day_of_week"].isin([5, 6]).astype(int)
    work["month"] = work["timestamp"].dt.month.astype(int)

    hour_frac = work["hour"] + work["minute_bin"] / 60.0
    work["hour_sin"] = np.sin(2.0 * np.pi * hour_frac / 24.0)
    work["hour_cos"] = np.cos(2.0 * np.pi * hour_frac / 24.0)
    work["dow_sin"] = np.sin(2.0 * np.pi * work["day_of_week"] / 7.0)
    work["dow_cos"] = np.cos(2.0 * np.pi * work["day_of_week"] / 7.0)

    grp = work.groupby("lot_id")["occupancy_rate"]
    work["lag_15m"] = grp.shift(1)
    work["lag_1h"] = grp.shift(4)
    work["lag_24h"] = grp.shift(96)
    work["lag_7d"] = grp.shift(672)

    # Strict past-only rolling means (shift(1) prevents leaking target into rolling mean)
    work["roll_mean_1h"] = grp.transform(lambda s: s.shift(1).rolling(4, min_periods=1).mean())
    work["roll_mean_24h"] = grp.transform(lambda s: s.shift(1).rolling(96, min_periods=1).mean())

    return work


def _lookup_baseline(
    lot_id: int,
    dow: int,
    hour: int,
    minute_bin: int,
    slot_map: dict[tuple[int, int, int, int], float],
    hour_map: dict[tuple[int, int], float],
    lot_map: dict[int, float],
    global_mean: float,
) -> float:
    val = slot_map.get((lot_id, dow, hour, minute_bin))
    if val is not None:
        return val
    val = hour_map.get((lot_id, hour))
    if val is not None:
        return val
    return lot_map.get(lot_id, global_mean)


def train_prediction_models(db: Session, persist_metrics: bool = True) -> TrainedArtifacts:
    """Train LightGBM point & quantile models on historical_occupancy using chronological split."""
    global _CACHED_ARTIFACTS

    rows = (
        db.query(
            HistoricalOccupancy.lot_id,
            HistoricalOccupancy.timestamp,
            HistoricalOccupancy.occupied_slots,
            HistoricalOccupancy.capacity,
            HistoricalOccupancy.occupancy_rate,
            HistoricalOccupancy.source_type,
        )
        .order_by(HistoricalOccupancy.lot_id.asc(), HistoricalOccupancy.timestamp.asc())
        .all()
    )
    if not rows:
        raise ValueError("Cannot train prediction engine: historical_occupancy table is empty.")

    raw_df = pd.DataFrame(
        [
            {
                "lot_id": int(r.lot_id),
                "timestamp": r.timestamp,
                "occupied_slots": int(r.occupied_slots),
                "capacity": int(r.capacity),
                "occupancy_rate": float(r.occupancy_rate),
                "source_type": str(r.source_type),
            }
            for r in rows
        ]
    )
    raw_df["timestamp"] = pd.to_datetime(raw_df["timestamp"])
    lot_row_counts = {int(k): int(v) for k, v in raw_df.groupby("lot_id").size().items()}
    latest_ts = raw_df["timestamp"].max().to_pydatetime()
    source_counts = raw_df["source_type"].value_counts().to_dict()
    dataset_source = "simulated" if "simulated" in source_counts else next(iter(source_counts.keys()), "simulated")

    featured = _engineer_features(raw_df)
    model_df = featured.dropna(subset=["lag_7d", "lag_24h", "lag_1h", "lag_15m"]).copy()
    model_df = model_df.sort_values(["timestamp", "lot_id"]).reset_index(drop=True)

    # Strict chronological train/test split by timestamp (80% train / 20% test)
    unique_ts = np.sort(model_df["timestamp"].unique())
    split_idx = max(1, int(len(unique_ts) * 0.80))
    cutoff_ts = unique_ts[split_idx - 1]

    train_df = model_df.loc[model_df["timestamp"] <= cutoff_ts].copy()
    test_df = model_df.loc[model_df["timestamp"] > cutoff_ts].copy()
    if test_df.empty:
        # Fallback split if dataset is very short
        n_split = max(1, int(len(model_df) * 0.80))
        train_df = model_df.iloc[:n_split].copy()
        test_df = model_df.iloc[n_split:].copy()

    # Build historical baseline lookup ONLY from training data (no leakage)
    global_train_mean = float(train_df["occupancy_rate"].mean())
    slot_grp = (
        train_df.groupby(["lot_id", "day_of_week", "hour", "minute_bin"])["occupancy_rate"]
        .mean()
        .to_dict()
    )
    baseline_slot_map = {(int(k[0]), int(k[1]), int(k[2]), int(k[3])): float(v) for k, v in slot_grp.items()}
    hour_grp = train_df.groupby(["lot_id", "hour"])["occupancy_rate"].mean().to_dict()
    baseline_lot_hour_map = {(int(k[0]), int(k[1])): float(v) for k, v in hour_grp.items()}
    lot_grp = train_df.groupby("lot_id")["occupancy_rate"].mean().to_dict()
    baseline_lot_mean_map = {int(k): float(v) for k, v in lot_grp.items()}

    X_train = train_df[FEATURE_COLS]
    y_train = train_df["occupancy_rate"].to_numpy()
    X_test = test_df[FEATURE_COLS]
    y_test = test_df["occupancy_rate"].to_numpy()

    point_model = lgb.LGBMRegressor(
        objective="regression",
        n_estimators=180,
        learning_rate=0.05,
        num_leaves=31,
        subsample_for_bin=50000,
        random_state=42,
        n_jobs=2,
        verbose=-1,
    )
    lower_model = lgb.LGBMRegressor(
        objective="quantile",
        alpha=0.10,
        n_estimators=140,
        learning_rate=0.05,
        num_leaves=31,
        random_state=42,
        n_jobs=2,
        verbose=-1,
    )
    upper_model = lgb.LGBMRegressor(
        objective="quantile",
        alpha=0.90,
        n_estimators=140,
        learning_rate=0.05,
        num_leaves=31,
        random_state=42,
        n_jobs=2,
        verbose=-1,
    )

    point_model.fit(X_train, y_train, categorical_feature=["lot_id"])
    lower_model.fit(X_train, y_train, categorical_feature=["lot_id"])
    upper_model.fit(X_train, y_train, categorical_feature=["lot_id"])

    y_pred = np.clip(point_model.predict(X_test), 0.0, 1.0)
    y_low = np.clip(lower_model.predict(X_test), 0.0, 1.0)
    y_high = np.clip(upper_model.predict(X_test), 0.0, 1.0)

    baseline_pred = np.array(
        [
            _lookup_baseline(
                int(row.lot_id),
                int(row.day_of_week),
                int(row.hour),
                int(row.minute_bin),
                baseline_slot_map,
                baseline_lot_hour_map,
                baseline_lot_mean_map,
                global_train_mean,
            )
            for row in test_df.itertuples(index=False)
        ],
        dtype=float,
    )

    lgbm_mae = round(float(mean_absolute_error(y_test, y_pred)), 5)
    lgbm_rmse = round(float(root_mean_squared_error(y_test, y_pred)), 5)
    baseline_mae = round(float(mean_absolute_error(y_test, baseline_pred)), 5)
    baseline_rmse = round(float(root_mean_squared_error(y_test, baseline_pred)), 5)
    beats_baseline = (lgbm_mae < baseline_mae) and (lgbm_rmse < baseline_rmse)

    trained_at = datetime.now(timezone.utc).replace(tzinfo=None)
    mae_improvement_pct = (
        round(((baseline_mae - lgbm_mae) / baseline_mae) * 100.0, 2) if baseline_mae > 0 else 0.0
    )
    rmse_improvement_pct = (
        round(((baseline_rmse - lgbm_rmse) / baseline_rmse) * 100.0, 2) if baseline_rmse > 0 else 0.0
    )

    metrics = {
        "model_name": f"LightGBM Regressor ({MODEL_VERSION})",
        "mae": lgbm_mae,
        "rmse": lgbm_rmse,
        "baseline_mae": baseline_mae,
        "baseline_rmse": baseline_rmse,
        "mae_improvement_pct": mae_improvement_pct,
        "rmse_improvement_pct": rmse_improvement_pct,
        "model_beats_baseline": bool(beats_baseline),
        "active_source": "Predicted" if beats_baseline else "Baseline",
        "dataset_source": dataset_source,
        "sample_count": int(len(model_df)),
        "train_sample_count": int(len(train_df)),
        "test_sample_count": int(len(test_df)),
        "train_start": train_df["timestamp"].min().isoformat(),
        "train_end": train_df["timestamp"].max().isoformat(),
        "test_start": test_df["timestamp"].min().isoformat(),
        "test_end": test_df["timestamp"].max().isoformat(),
        "trained_at": trained_at.isoformat(),
    }

    if persist_metrics:
        db.query(ModelMetric).update({ModelMetric.is_active: False})
        db.add(
            ModelMetric(
                model_name=metrics["model_name"],
                mae=lgbm_mae,
                rmse=lgbm_rmse,
                baseline_mae=baseline_mae,
                baseline_rmse=baseline_rmse,
                dataset_source=dataset_source,
                sample_count=int(len(model_df)),
                is_active=bool(beats_baseline),
                trained_at=trained_at,
            )
        )
        db.commit()

    # Build held-out test actual-vs-predicted series (latest 96 intervals = 24h per lot)
    test_eval_df = test_df[["lot_id", "timestamp", "capacity", "occupancy_rate"]].copy()
    test_eval_df["pred_rate"] = y_pred
    test_eval_df["low_rate"] = np.minimum(y_low, y_pred)
    test_eval_df["high_rate"] = np.maximum(y_high, y_pred)
    test_eval_df["base_rate"] = baseline_pred

    lot_test_series: dict[int, list[dict]] = {}
    for lid, grp in test_eval_df.groupby("lot_id"):
        tail = grp.sort_values("timestamp").tail(96)
        # Downsample every 4th point (hourly) or keep all 24h points (keep hourly 24 points for crisp dashboard chart)
        hourly_tail = tail.iloc[::4]
        lot_test_series[int(lid)] = [
            {
                "timestamp": r.timestamp.isoformat(),
                "label": r.timestamp.strftime("%d %b %H:%M"),
                "actual_occupancy_pct": round(float(r.occupancy_rate) * 100.0, 1),
                "predicted_occupancy_pct": round(float(r.pred_rate) * 100.0, 1),
                "baseline_occupancy_pct": round(float(r.base_rate) * 100.0, 1),
                "lower_pct": round(float(r.low_rate) * 100.0, 1),
                "upper_pct": round(float(r.high_rate) * 100.0, 1),
            }
            for r in hourly_tail.itertuples(index=False)
        ]

    # Build weekday vs weekend hourly patterns per lot from full historical dataset
    lot_daily_pattern: dict[int, list[dict]] = {}
    grouped_daily = featured.groupby(["lot_id", "hour", "is_weekend"])["occupancy_rate"].mean().to_dict()
    for lid in lot_row_counts.keys():
        lot_daily_pattern[lid] = [
            {
                "hour": h,
                "hour_label": f"{h:02d}:00",
                "weekday_pct": round(float(grouped_daily.get((lid, h, 0), 0.0)) * 100.0, 1),
                "weekend_pct": round(float(grouped_daily.get((lid, h, 1), 0.0)) * 100.0, 1),
            }
            for h in range(24)
        ]

    artifacts = TrainedArtifacts(
        point_model=point_model,
        lower_model=lower_model,
        upper_model=upper_model,
        baseline_slot_map=baseline_slot_map,
        baseline_lot_hour_map=baseline_lot_hour_map,
        baseline_lot_mean_map=baseline_lot_mean_map,
        global_train_mean=global_train_mean,
        model_beats_baseline=beats_baseline,
        metrics=metrics,
        lot_test_series=lot_test_series,
        lot_daily_pattern=lot_daily_pattern,
        lot_row_counts=lot_row_counts,
        latest_data_timestamp=latest_ts,
        dataset_source=dataset_source,
        raw_total_count=int(len(raw_df)),
    )
    _CACHED_ARTIFACTS = artifacts
    _write_dashboard_snapshot(artifacts)
    _save_model_bundle(artifacts)
    return artifacts


def _write_dashboard_snapshot(artifacts: TrainedArtifacts) -> None:
    try:
        ARTIFACT_JSON.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "metrics": artifacts.metrics,
            "lot_test_series": {str(k): v for k, v in artifacts.lot_test_series.items()},
            "lot_daily_pattern": {str(k): v for k, v in artifacts.lot_daily_pattern.items()},
        }
        ARTIFACT_JSON.write_text(json.dumps(payload), encoding="utf-8")
    except Exception:
        pass


def _save_model_bundle(artifacts: TrainedArtifacts) -> None:
    try:
        MODEL_BUNDLE_PATH.parent.mkdir(parents=True, exist_ok=True)
        with MODEL_BUNDLE_PATH.open("wb") as fh:
            pickle.dump(artifacts, fh)
    except Exception:
        pass


def _try_load_model_bundle(db: Session) -> Optional[TrainedArtifacts]:
    if not MODEL_BUNDLE_PATH.exists():
        return None
    try:
        total_cnt, max_ts = db.query(
            func.count(HistoricalOccupancy.id),
            func.max(HistoricalOccupancy.timestamp),
        ).first()
        with MODEL_BUNDLE_PATH.open("rb") as fh:
            bundle: TrainedArtifacts = pickle.load(fh)
        if (
            getattr(bundle, "raw_total_count", 0) == int(total_cnt or 0)
            and bundle.latest_data_timestamp == max_ts
        ):
            return bundle
    except Exception:
        return None
    return None


def ensure_models_loaded(db: Session, force_retrain: bool = False) -> TrainedArtifacts:
    global _CACHED_ARTIFACTS
    if _CACHED_ARTIFACTS is not None and not force_retrain:
        return _CACHED_ARTIFACTS
    with _MODEL_LOCK:
        if _CACHED_ARTIFACTS is not None and not force_retrain:
            return _CACHED_ARTIFACTS
        if not force_retrain:
            loaded = _try_load_model_bundle(db)
            if loaded is not None:
                _CACHED_ARTIFACTS = loaded
                if not ARTIFACT_JSON.exists():
                    _write_dashboard_snapshot(loaded)
                return loaded
        return train_prediction_models(db, persist_metrics=True)


def _check_fresh_live_record(
    db: Session,
    lot_id: int,
    target_dt: datetime,
) -> Optional[OccupancyRecord]:
    """Never overwrite fresh live sensor data with predictions."""
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    if abs((target_dt - now_naive).total_seconds()) > 1800:
        return None
    cutoff = now_naive - timedelta(minutes=30)
    return (
        db.query(OccupancyRecord)
        .filter(
            OccupancyRecord.lot_id == lot_id,
            OccupancyRecord.source_type == "live",
            OccupancyRecord.timestamp >= cutoff,
            OccupancyRecord.occupied_slots.isnot(None),
        )
        .order_by(desc(OccupancyRecord.timestamp))
        .first()
    )


def _build_inference_features(
    db: Session,
    artifacts: TrainedArtifacts,
    lot: ParkingLot,
    target_dt: datetime,
) -> tuple[pd.DataFrame, float, float]:
    """
    Build feature vector for target_dt using actual historical observations when available,
    falling back cleanly to historical weekday/time-bin baseline for unobserved future lags.
    Returns (features_df, baseline_rate, horizon_days).
    """
    dow = target_dt.weekday()
    hour = target_dt.hour
    minute_bin = (target_dt.minute // 15) * 15
    month = target_dt.month
    is_weekend = 1 if dow >= 5 else 0

    baseline_rate = _lookup_baseline(
        lot.id,
        dow,
        hour,
        minute_bin,
        artifacts.baseline_slot_map,
        artifacts.baseline_lot_hour_map,
        artifacts.baseline_lot_mean_map,
        artifacts.global_train_mean,
    )

    # Fetch last 8 days of history for this lot to resolve lags accurately
    latest_rows = (
        db.query(HistoricalOccupancy.timestamp, HistoricalOccupancy.occupancy_rate)
        .filter(HistoricalOccupancy.lot_id == lot.id)
        .order_by(desc(HistoricalOccupancy.timestamp))
        .limit(8 * 96)
        .all()
    )
    ts_rate_map = {r.timestamp: float(r.occupancy_rate) for r in latest_rows}
    latest_ts = latest_rows[0].timestamp if latest_rows else target_dt
    horizon_days = max(0.0, (target_dt - latest_ts).total_seconds() / 86400.0)

    target_floored = target_dt.replace(minute=minute_bin, second=0, microsecond=0)

    def resolve_lag(delta: timedelta) -> float:
        lag_ts = target_floored - delta
        exact = ts_rate_map.get(lag_ts)
        if exact is not None:
            return exact
        # If target lag is in the unobserved future beyond latest_ts, use historical profile at lag_ts
        return _lookup_baseline(
            lot.id,
            lag_ts.weekday(),
            lag_ts.hour,
            (lag_ts.minute // 15) * 15,
            artifacts.baseline_slot_map,
            artifacts.baseline_lot_hour_map,
            artifacts.baseline_lot_mean_map,
            artifacts.global_train_mean,
        )

    lag_15m = resolve_lag(timedelta(minutes=15))
    lag_1h = resolve_lag(timedelta(hours=1))
    lag_24h = resolve_lag(timedelta(days=1))
    lag_7d = resolve_lag(timedelta(days=7))

    roll_1h_vals = [resolve_lag(timedelta(minutes=15 * k)) for k in range(1, 5)]
    roll_mean_1h = float(np.mean(roll_1h_vals))
    roll_24h_vals = [resolve_lag(timedelta(hours=k)) for k in range(1, 25)]
    roll_mean_24h = float(np.mean(roll_24h_vals))

    hour_frac = hour + minute_bin / 60.0
    row = {
        "lot_id": int(lot.id),
        "capacity": int(lot.capacity),
        "hour": int(hour),
        "minute_bin": int(minute_bin),
        "day_of_week": int(dow),
        "is_weekend": int(is_weekend),
        "month": int(month),
        "hour_sin": math.sin(2.0 * math.pi * hour_frac / 24.0),
        "hour_cos": math.cos(2.0 * math.pi * hour_frac / 24.0),
        "dow_sin": math.sin(2.0 * math.pi * dow / 7.0),
        "dow_cos": math.cos(2.0 * math.pi * dow / 7.0),
        "lag_15m": lag_15m,
        "lag_1h": lag_1h,
        "lag_24h": lag_24h,
        "lag_7d": lag_7d,
        "roll_mean_1h": roll_mean_1h,
        "roll_mean_24h": roll_mean_24h,
    }
    return pd.DataFrame([row])[FEATURE_COLS], baseline_rate, horizon_days


def predict_for_lot(
    db: Session,
    lot: ParkingLot,
    arrival_time: datetime,
    *,
    persist: bool = True,
    artifacts: Optional[TrainedArtifacts] = None,
) -> dict:
    """Predict occupancy and uncertainty for a parking lot at arrival_time."""
    # 1. Never overwrite verified fresh live telemetry
    live_row = _check_fresh_live_record(db, lot.id, arrival_time)
    if live_row is not None:
        occ = max(0, min(lot.capacity, int(live_row.occupied_slots)))
        free = max(0, lot.capacity - occ)
        rate = round(occ / max(lot.capacity, 1), 4)
        return {
            "lot_id": lot.id,
            "lot_name": lot.name,
            "capacity": lot.capacity,
            "arrival_time": arrival_time.isoformat(),
            "predicted_occupied_slots": occ,
            "predicted_occupancy_rate": rate,
            "predicted_free_slots": free,
            "lower_bound_occupied_slots": occ,
            "upper_bound_occupied_slots": occ,
            "lower_bound_free_slots": free,
            "upper_bound_free_slots": free,
            "availability_source": "Live",
            "data_label": "Live telemetry",
            "confidence": 1.0,
            "uncertainty_interval_width": 0.0,
            "high_uncertainty": False,
            "uncertainty_warning": None,
            "last_updated": live_row.timestamp.isoformat(),
            "model_metrics": None,
            "data_source_explanation": "Fresh live sensor occupancy reading recorded within the last 30 minutes.",
        }

    if artifacts is None:
        artifacts = ensure_models_loaded(db)

    # 2. Handle insufficient historical data cleanly -> Unknown
    lot_hist_count = artifacts.lot_row_counts.get(lot.id, 0)
    if lot_hist_count < MIN_LOT_HISTORY_ROWS:
        return {
            "lot_id": lot.id,
            "lot_name": lot.name,
            "capacity": lot.capacity,
            "arrival_time": arrival_time.isoformat(),
            "predicted_occupied_slots": None,
            "predicted_occupancy_rate": None,
            "predicted_free_slots": None,
            "lower_bound_occupied_slots": None,
            "upper_bound_occupied_slots": None,
            "lower_bound_free_slots": None,
            "upper_bound_free_slots": None,
            "availability_source": "Unknown",
            "data_label": "Insufficient historical data",
            "confidence": 0.0,
            "uncertainty_interval_width": 1.0,
            "high_uncertainty": True,
            "uncertainty_warning": (
                f"Only {lot_hist_count} historical intervals available (minimum {MIN_LOT_HISTORY_ROWS} required)."
            ),
            "last_updated": None,
            "model_metrics": artifacts.metrics,
            "data_source_explanation": "Insufficient historical records for this facility; returning Unknown instead of guessing.",
        }

    X_inf, baseline_rate, horizon_days = _build_inference_features(db, artifacts, lot, arrival_time)
    raw_pred = float(np.clip(artifacts.point_model.predict(X_inf)[0], 0.0, 1.0))
    raw_low = float(np.clip(artifacts.lower_model.predict(X_inf)[0], 0.0, 1.0))
    raw_high = float(np.clip(artifacts.upper_model.predict(X_inf)[0], 0.0, 1.0))

    # Gating rule: only label "Predicted" if LightGBM beat baseline on chronological held-out test set
    if artifacts.model_beats_baseline:
        pred_rate = raw_pred
        source = "Predicted"
        explanation = (
            f"LightGBM forecast (trained on {artifacts.dataset_source} 15-min history; "
            f"test MAE {artifacts.metrics['mae']:.4f} vs baseline {artifacts.metrics['baseline_mae']:.4f})."
        )
    else:
        pred_rate = baseline_rate
        source = "Baseline"
        explanation = (
            f"Historical weekday/time-bin baseline average used because LightGBM did not beat "
            f"baseline MAE on held-out test data."
        )

    low_rate = min(pred_rate, raw_low)
    high_rate = max(pred_rate, raw_high)
    interval_width = round(max(0.0, high_rate - low_rate), 4)

    # Apply honest horizon uncertainty decay beyond 48 hours ahead of latest data
    horizon_penalty = min(0.35, max(0.0, (horizon_days - 2.0) * 0.03))
    confidence = round(max(0.05, min(0.99, 1.0 - interval_width - horizon_penalty)), 4)
    high_uncertainty = confidence < 0.60

    pred_occ = int(round(pred_rate * lot.capacity))
    pred_free = max(0, lot.capacity - pred_occ)
    low_occ = int(round(low_rate * lot.capacity))
    high_occ = int(round(high_rate * lot.capacity))
    low_free = max(0, lot.capacity - high_occ)
    high_free = max(0, lot.capacity - low_occ)

    uncertainty_warning = None
    if high_uncertainty:
        uncertainty_warning = (
            f"High forecast uncertainty (confidence {round(confidence * 100)}%). "
            f"Expected free spaces range widely ({low_free}–{high_free} slots)."
        )

    last_updated_iso = (
        artifacts.latest_data_timestamp.isoformat() if artifacts.latest_data_timestamp else None
    )

    if persist:
        db.add(
            Prediction(
                lot_id=lot.id,
                target_timestamp=arrival_time.replace(tzinfo=None, microsecond=0),
                predicted_occupied_slots=pred_occ,
                predicted_free_slots=pred_free,
                lower_bound_slots=low_free,
                upper_bound_slots=high_free,
                confidence=confidence,
                source_type=source,
                model_version=MODEL_VERSION if source == "Predicted" else "baseline-v1",
            )
        )
        db.commit()

    return {
        "lot_id": lot.id,
        "lot_name": lot.name,
        "capacity": lot.capacity,
        "arrival_time": arrival_time.isoformat(),
        "predicted_occupied_slots": pred_occ,
        "predicted_occupancy_rate": round(pred_rate, 4),
        "predicted_free_slots": pred_free,
        "lower_bound_occupied_slots": low_occ,
        "upper_bound_occupied_slots": high_occ,
        "lower_bound_free_slots": low_free,
        "upper_bound_free_slots": high_free,
        "availability_source": source,
        "data_label": "Simulated historical data" if artifacts.dataset_source == "simulated" else artifacts.dataset_source.title(),
        "confidence": confidence,
        "uncertainty_interval_width": interval_width,
        "high_uncertainty": high_uncertainty,
        "uncertainty_warning": uncertainty_warning,
        "last_updated": last_updated_iso,
        "model_metrics": artifacts.metrics,
        "data_source_explanation": explanation,
    }


def build_24h_forecast_curve(
    db: Session,
    lot: ParkingLot,
    anchor_date: datetime,
    artifacts: Optional[TrainedArtifacts] = None,
) -> list[dict]:
    if artifacts is None:
        artifacts = ensure_models_loaded(db)
    day_start = anchor_date.replace(hour=0, minute=0, second=0, microsecond=0)
    points = []
    for hour in range(24):
        ts = day_start + timedelta(hours=hour)
        pred = predict_for_lot(db, lot, ts, persist=False, artifacts=artifacts)
        occ_pct = (
            round((pred["predicted_occupancy_rate"] or 0.0) * 100.0, 1)
            if pred["predicted_occupancy_rate"] is not None
            else None
        )
        low_pct = (
            round((pred["lower_bound_occupied_slots"] / max(lot.capacity, 1)) * 100.0, 1)
            if pred["lower_bound_occupied_slots"] is not None
            else None
        )
        high_pct = (
            round((pred["upper_bound_occupied_slots"] / max(lot.capacity, 1)) * 100.0, 1)
            if pred["upper_bound_occupied_slots"] is not None
            else None
        )
        points.append(
            {
                "hour": hour,
                "hour_label": f"{hour:02d}:00",
                "timestamp": ts.isoformat(),
                "predicted_occupancy_pct": occ_pct,
                "predicted_free_slots": pred["predicted_free_slots"],
                "lower_free_slots": pred["lower_bound_free_slots"],
                "upper_free_slots": pred["upper_bound_free_slots"],
                "lower_occupancy_pct": low_pct,
                "upper_occupancy_pct": high_pct,
                "confidence": pred["confidence"],
                "high_uncertainty": pred["high_uncertainty"],
                "availability_source": pred["availability_source"],
            }
        )
    return points


def predict_for_zone(
    db: Session,
    lot: ParkingLot,
    floor: ParkingFloor,
    zone: ParkingZone,
    arrival_time: datetime,
) -> dict:
    """Forecast occupancy for a specific zone strictly from real zone-level telemetry.

    Returns availability_source='Unknown' and predicted_occupancy_rate=None whenever
    insufficient zone telemetry exists—never fabricates or copies lot-level averages as zone data.
    """
    rows = (
        db.query(ZoneHistoricalOccupancy)
        .filter(ZoneHistoricalOccupancy.zone_id == zone.id)
        .order_by(ZoneHistoricalOccupancy.timestamp.asc())
        .all()
    )
    sample_count = len(rows)
    if sample_count < MIN_ZONE_HISTORY_ROWS:
        return {
            "predicted_occupied_slots": None,
            "predicted_free_slots": None,
            "predicted_occupancy_rate": None,
            "availability_source": "Unknown",
            "data_label": (
                "No zone-level telemetry yet"
                if sample_count == 0
                else f"Insufficient zone telemetry ({sample_count}/{MIN_ZONE_HISTORY_ROWS} samples)"
            ),
            "sample_count": sample_count,
            "is_crowded": False,
        }

    target_hour = arrival_time.hour
    target_dow = arrival_time.weekday()
    target_bin = (arrival_time.minute // 15) * 15
    target_weekend = 1 if target_dow >= 5 else 0

    pred_rate: Optional[float] = None
    source_label = "Baseline"

    if sample_count >= MIN_LOT_HISTORY_ROWS:
        df = pd.DataFrame(
            [
                {
                    "hour": r.hour,
                    "minute_bin": r.minute_bin,
                    "day_of_week": r.day_of_week,
                    "is_weekend": int(bool(r.is_weekend)),
                    "hour_sin": math.sin(2.0 * math.pi * r.hour / 24.0),
                    "hour_cos": math.cos(2.0 * math.pi * r.hour / 24.0),
                    "dow_sin": math.sin(2.0 * math.pi * r.day_of_week / 7.0),
                    "dow_cos": math.cos(2.0 * math.pi * r.day_of_week / 7.0),
                    "occupancy_rate": float(r.occupancy_rate),
                }
                for r in rows
            ]
        )
        feat_cols = ["hour", "minute_bin", "day_of_week", "is_weekend", "hour_sin", "hour_cos", "dow_sin", "dow_cos"]
        split_idx = max(24, int(len(df) * 0.8))
        train_df = df.iloc[:split_idx]
        test_df = df.iloc[split_idx:]
        if len(test_df) >= 8:
            model = lgb.LGBMRegressor(
                n_estimators=60,
                learning_rate=0.08,
                num_leaves=15,
                min_child_samples=8,
                random_state=42,
                verbose=-1,
                n_jobs=1,
            )
            model.fit(train_df[feat_cols], train_df["occupancy_rate"])
            test_preds = np.clip(model.predict(test_df[feat_cols]), 0.0, 1.0)
            model_mae = float(mean_absolute_error(test_df["occupancy_rate"], test_preds))
            hour_mean = train_df.groupby("hour")["occupancy_rate"].mean().to_dict()
            global_mean = float(train_df["occupancy_rate"].mean())
            base_preds = [hour_mean.get(int(h), global_mean) for h in test_df["hour"]]
            base_mae = float(mean_absolute_error(test_df["occupancy_rate"], base_preds))
            if model_mae <= base_mae:
                full_model = lgb.LGBMRegressor(
                    n_estimators=60,
                    learning_rate=0.08,
                    num_leaves=15,
                    min_child_samples=8,
                    random_state=42,
                    verbose=-1,
                    n_jobs=1,
                )
                full_model.fit(df[feat_cols], df["occupancy_rate"])
                x_inf = pd.DataFrame(
                    [
                        {
                            "hour": target_hour,
                            "minute_bin": target_bin,
                            "day_of_week": target_dow,
                            "is_weekend": target_weekend,
                            "hour_sin": math.sin(2.0 * math.pi * target_hour / 24.0),
                            "hour_cos": math.cos(2.0 * math.pi * target_hour / 24.0),
                            "dow_sin": math.sin(2.0 * math.pi * target_dow / 7.0),
                            "dow_cos": math.cos(2.0 * math.pi * target_dow / 7.0),
                        }
                    ]
                )
                pred_rate = float(np.clip(full_model.predict(x_inf)[0], 0.0, 1.0))
                source_label = "Predicted"

    if pred_rate is None:
        exact_bin = [
            float(r.occupancy_rate)
            for r in rows
            if r.day_of_week == target_dow and r.hour == target_hour
        ]
        same_hour = [float(r.occupancy_rate) for r in rows if r.hour == target_hour]
        pool = exact_bin or same_hour or [float(r.occupancy_rate) for r in rows]
        pred_rate = float(np.clip(sum(pool) / max(len(pool), 1), 0.0, 1.0))
        source_label = "Baseline"

    zone_cap = max(1, int(zone.total_capacity))
    pred_occ = int(round(pred_rate * zone_cap))
    pred_free = max(0, zone_cap - pred_occ)
    sources = sorted({r.source_type for r in rows})
    return {
        "predicted_occupied_slots": pred_occ,
        "predicted_free_slots": pred_free,
        "predicted_occupancy_rate": round(pred_rate, 4),
        "availability_source": source_label,
        "data_label": f"Zone telemetry ({', '.join(sources)})",
        "sample_count": sample_count,
        "is_crowded": pred_rate >= 0.75,
    }


def summarize_zone_demand_insights(
    db: Session,
    lot: ParkingLot,
    floor_rows: list[dict],
    arrival_time: datetime,
) -> dict:
    """Build honest floor & zone demand insights without fabricating missing zone history."""
    lot_pred = predict_for_lot(db, lot, arrival_time, persist=False)
    fac_rate = lot_pred.get("predicted_occupancy_rate")
    fac_source = lot_pred.get("availability_source", "Unknown")

    zone_items = [z for fl in floor_rows for z in fl.get("zones", [])]
    telemetry_zones = [
        z for z in zone_items if z["forecast"]["predicted_occupancy_rate"] is not None
    ]

    if not telemetry_zones:
        return {
            "has_sufficient_zone_telemetry": False,
            "facility_forecast_occupancy_rate": fac_rate,
            "facility_forecast_source": fac_source,
            "crowded_floors": [],
            "high_demand_zones": [],
            "less_crowded_alternatives": [],
            "summary_message": (
                "No zone-level historical telemetry recorded yet; per-zone forecasts are marked Unknown. "
                "Zone selection uses real-time confirmed owner bookable capacity."
            ),
        }

    crowded_floors: list[str] = []
    for fl in floor_rows:
        fl_rates = [
            z["forecast"]["predicted_occupancy_rate"]
            for z in fl.get("zones", [])
            if z["forecast"]["predicted_occupancy_rate"] is not None
        ]
        if fl_rates and (sum(fl_rates) / len(fl_rates)) >= 0.70:
            crowded_floors.append(fl["name"])

    sorted_by_demand = sorted(
        telemetry_zones,
        key=lambda z: z["forecast"]["predicted_occupancy_rate"],
        reverse=True,
    )
    high_demand = [
        f"{z['floor_name']} · {z['name']} ({round(z['forecast']['predicted_occupancy_rate'] * 100)}%)"
        for z in sorted_by_demand
        if z["forecast"]["predicted_occupancy_rate"] >= 0.70
    ]
    less_crowded = [
        f"{z['floor_name']} · {z['name']} ({round(z['forecast']['predicted_occupancy_rate'] * 100)}%)"
        for z in reversed(sorted_by_demand)
        if z["forecast"]["predicted_occupancy_rate"] < 0.70
        and z.get("is_active")
        and z.get("availability_status") == "available"
    ][:3]

    if high_demand and less_crowded:
        msg = (
            f"High predicted demand in {', '.join(high_demand[:2])}. "
            f"Less crowded alternatives: {', '.join(less_crowded[:2])}."
        )
    elif high_demand:
        msg = f"High predicted demand detected in {', '.join(high_demand[:2])}."
    else:
        msg = "Zone telemetry indicates balanced predicted demand across monitored zones."

    return {
        "has_sufficient_zone_telemetry": True,
        "facility_forecast_occupancy_rate": fac_rate,
        "facility_forecast_source": fac_source,
        "crowded_floors": crowded_floors,
        "high_demand_zones": high_demand,
        "less_crowded_alternatives": less_crowded,
        "summary_message": msg,
    }

