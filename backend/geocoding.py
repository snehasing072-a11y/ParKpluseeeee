import json
import math
import re
import threading
import time
from pathlib import Path
from typing import Optional

import httpx

from backend.database import DATA_DIR

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_USER_AGENT = "ParkPulse-GreaterNoida/1.0 (https://parkpulse.local; contact: dev@parkpulse.local)"
GREATER_NOIDA_CENTER = (28.4744, 77.5085)
MAX_NCR_RADIUS_METERS = 40_000.0
CACHE_TTL_SECONDS = 7 * 24 * 60 * 60  # 7 days
CACHE_FILE = DATA_DIR / "geocode_cache.json"

_CACHE_LOCK = threading.Lock()
_RATE_LOCK = threading.Lock()
_LAST_NOMINATIM_CALL_MONOTONIC = 0.0
_MEMORY_CACHE: dict[str, dict] = {}
_CACHE_LOADED = False

# Ordered longest/most-specific keys first for accurate area fallback matching
GREATER_NOIDA_AREA_CENTROIDS: list[tuple[str, float, float, str]] = [
    ("the grand venice", 28.4583, 77.5276, "The Grand Venice Mall, Site IV, Greater Noida"),
    ("grand venice", 28.4583, 77.5276, "The Grand Venice Mall, Site IV, Greater Noida"),
    ("venice mall", 28.4583, 77.5276, "The Grand Venice Mall, Site IV, Greater Noida"),
    ("knowledge park iii", 28.4725, 77.4836, "Knowledge Park III, Greater Noida"),
    ("knowledge park 3", 28.4725, 77.4836, "Knowledge Park III, Greater Noida"),
    ("knowledge park ii", 28.4622, 77.4956, "Knowledge Park II, Greater Noida"),
    ("knowledge park 2", 28.4622, 77.4956, "Knowledge Park II, Greater Noida"),
    ("knowledge park i", 28.4702, 77.4995, "Knowledge Park I, Greater Noida"),
    ("knowledge park 1", 28.4702, 77.4995, "Knowledge Park I, Greater Noida"),
    ("knowledge park", 28.4660, 77.4930, "Knowledge Park, Greater Noida"),
    ("india expo", 28.4622, 77.4956, "India Expo Centre & Mart, Knowledge Park II, Greater Noida"),
    ("expo mart", 28.4622, 77.4956, "India Expo Centre & Mart, Knowledge Park II, Greater Noida"),
    ("pari chowk", 28.4671, 77.5138, "Pari Chowk, Greater Noida"),
    ("ansal plaza", 28.4639, 77.5194, "Ansal Plaza, Site IV, Greater Noida"),
    ("site iv", 28.4583, 77.5276, "Site IV Commercial Area, Greater Noida"),
    ("site 4", 28.4583, 77.5276, "Site IV Commercial Area, Greater Noida"),
    ("jagat farm", 28.4832, 77.5015, "Jagat Farm Market, Gamma 1, Greater Noida"),
    ("alpha 1", 28.4744, 77.5039, "Sector Alpha I, Greater Noida"),
    ("alpha i", 28.4744, 77.5039, "Sector Alpha I, Greater Noida"),
    ("alpha 2", 28.4728, 77.5162, "Sector Alpha II, Greater Noida"),
    ("alpha ii", 28.4728, 77.5162, "Sector Alpha II, Greater Noida"),
    ("beta 1", 28.4779, 77.5117, "Sector Beta I, Greater Noida"),
    ("beta i", 28.4779, 77.5117, "Sector Beta I, Greater Noida"),
    ("beta 2", 28.4819, 77.5158, "Sector Beta II, Greater Noida"),
    ("beta ii", 28.4819, 77.5158, "Sector Beta II, Greater Noida"),
    ("omaxe", 28.4819, 77.5158, "Omaxe Connaught Place, Beta 2, Greater Noida"),
    ("gamma 1", 28.4832, 77.5015, "Sector Gamma I, Greater Noida"),
    ("gamma i", 28.4832, 77.5015, "Sector Gamma I, Greater Noida"),
    ("gamma 2", 28.4885, 77.5095, "Sector Gamma II, Greater Noida"),
    ("gamma ii", 28.4885, 77.5095, "Sector Gamma II, Greater Noida"),
    ("delta 1", 28.4867, 77.5236, "Sector Delta I, Greater Noida"),
    ("delta i", 28.4867, 77.5236, "Sector Delta I, Greater Noida"),
    ("delta 2", 28.4912, 77.5290, "Sector Delta II, Greater Noida"),
    ("delta ii", 28.4912, 77.5290, "Sector Delta II, Greater Noida"),
    ("sharda", 28.4737, 77.4822, "Sharda Campus, Knowledge Park III, Greater Noida"),
    ("stellar", 28.4721, 77.4841, "Stellar IT Park, Knowledge Park III, Greater Noida"),
    ("galgotias", 28.4659, 77.4927, "Galgotias Campus, Knowledge Park II, Greater Noida"),
    ("surajpur", 28.5082, 77.4889, "Surajpur, Greater Noida"),
    ("swarn nagari", 28.4685, 77.5284, "Swarn Nagari, Greater Noida"),
    ("msx mall", 28.4685, 77.5284, "MSX Mall, Swarn Nagari, Greater Noida"),
    ("sector pi", 28.4596, 77.5372, "Sector Pi, Greater Noida"),
    ("jaypee greens", 28.4596, 77.5372, "Jaypee Greens, Sector Pi, Greater Noida"),
    ("omega", 28.4665, 77.5150, "Sector Omega, Greater Noida"),
    ("kasna", 28.4495, 77.5390, "Kasna, Greater Noida"),
    ("greater noida", GREATER_NOIDA_CENTER[0], GREATER_NOIDA_CENTER[1], "Greater Noida, Uttar Pradesh"),
]

_PLACE_CUE_RE = re.compile(
    r"\b(greater noida|noida|sector|chowk|mall|metro|park|market|road|marg|campus|plaza|block|gate|station|hub)\b",
    re.IGNORECASE,
)


class InvalidDestinationError(ValueError):
    """Raised when a destination string is empty, malformed, or outside Greater Noida."""


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6_371_000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return r * 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _normalize_query(destination: str) -> str:
    return re.sub(r"\s+", " ", destination.strip().lower())


def _load_disk_cache_locked() -> None:
    global _CACHE_LOADED
    if _CACHE_LOADED:
        return
    _CACHE_LOADED = True
    if not CACHE_FILE.exists():
        return
    try:
        raw = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            now = time.time()
            for k, v in raw.items():
                if isinstance(v, dict) and now - float(v.get("cached_at", 0)) < CACHE_TTL_SECONDS:
                    _MEMORY_CACHE[k] = v
    except Exception:
        pass


def _save_disk_cache_locked() -> None:
    try:
        CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        CACHE_FILE.write_text(json.dumps(_MEMORY_CACHE, indent=2), encoding="utf-8")
    except Exception:
        pass


def _get_cached_result(norm_query: str) -> Optional[dict]:
    with _CACHE_LOCK:
        _load_disk_cache_locked()
        entry = _MEMORY_CACHE.get(norm_query)
        if not entry:
            return None
        if time.time() - float(entry.get("cached_at", 0)) >= CACHE_TTL_SECONDS:
            _MEMORY_CACHE.pop(norm_query, None)
            return None
        result = dict(entry["data"])
        result["cached"] = True
        return result


def _store_cached_result(norm_query: str, data: dict) -> None:
    # Only cache authoritative Nominatim results, not transient network fallbacks
    if data.get("is_fallback"):
        return
    with _CACHE_LOCK:
        _load_disk_cache_locked()
        _MEMORY_CACHE[norm_query] = {
            "cached_at": time.time(),
            "data": data,
        }
        _save_disk_cache_locked()


def _match_area_centroid(norm_query: str) -> Optional[tuple[float, float, str, bool]]:
    for key, lat, lng, display_name in GREATER_NOIDA_AREA_CENTROIDS:
        if key in norm_query:
            is_specific = key != "greater noida"
            return lat, lng, display_name, is_specific
    return None


def _validate_destination_text(destination: str) -> str:
    cleaned = destination.strip()
    if len(cleaned) < 3:
        raise InvalidDestinationError("Destination must be at least 3 characters long.")
    if cleaned.isdigit() or not re.search(r"[A-Za-z]", cleaned):
        raise InvalidDestinationError(
            "Please enter a valid street, sector, or landmark name in Greater Noida."
        )
    return cleaned


def _query_nominatim(query_text: str, timeout_s: float = 4.0) -> list[dict]:
    global _LAST_NOMINATIM_CALL_MONOTONIC
    search_q = query_text
    if "greater noida" not in query_text.lower() and "noida" not in query_text.lower():
        search_q = f"{query_text}, Greater Noida, Uttar Pradesh, India"

    params = {
        "q": search_q,
        "format": "jsonv2",
        "limit": "5",
        "countrycodes": "in",
        "addressdetails": "1",
        "viewbox": "77.42,28.56,77.60,28.40",
        "bounded": "0",
    }
    headers = {
        "User-Agent": NOMINATIM_USER_AGENT,
        "Accept": "application/json",
        "Accept-Language": "en",
    }

    with _RATE_LOCK:
        elapsed = time.monotonic() - _LAST_NOMINATIM_CALL_MONOTONIC
        if _LAST_NOMINATIM_CALL_MONOTONIC > 0 and elapsed < 1.0:
            time.sleep(1.0 - elapsed)
        _LAST_NOMINATIM_CALL_MONOTONIC = time.monotonic()

        with httpx.Client(timeout=timeout_s, headers=headers) as client:
            response = client.get(NOMINATIM_URL, params=params)
            response.raise_for_status()
            payload = response.json()
            return payload if isinstance(payload, list) else []


def geocode_destination(
    destination: Optional[str],
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    *,
    timeout_s: float = 4.0,
    allow_nominatim: bool = True,
) -> dict:
    """
    Resolve a Greater Noida destination using explicit coordinates, cached Nominatim,
    live OpenStreetMap Nominatim, or an explicitly labelled Greater Noida centroid fallback.
    """
    if lat is not None and lng is not None:
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
            raise InvalidDestinationError("Provided destination coordinates are out of range.")
        label = (destination or "").strip() or f"Pinned Location ({lat:.5f}, {lng:.5f})"
        return {
            "query": label,
            "display_name": label,
            "latitude": round(float(lat), 6),
            "longitude": round(float(lng), 6),
            "source": "user_coordinates",
            "is_fallback": False,
            "accuracy": "exact",
            "cached": False,
            "warning": None,
        }

    if not destination:
        raise InvalidDestinationError("Enter a destination in Greater Noida.")

    cleaned = _validate_destination_text(destination)
    norm_query = _normalize_query(cleaned)

    cached = _get_cached_result(norm_query)
    if cached is not None:
        return cached

    nominatim_failed_reason: Optional[str] = None
    if allow_nominatim:
        try:
            candidates = _query_nominatim(cleaned, timeout_s=timeout_s)
            best_in_region = None
            best_dist = float("inf")
            for item in candidates:
                try:
                    c_lat = float(item["lat"])
                    c_lng = float(item["lon"])
                except (KeyError, TypeError, ValueError):
                    continue
                dist = haversine_meters(GREATER_NOIDA_CENTER[0], GREATER_NOIDA_CENTER[1], c_lat, c_lng)
                if dist <= MAX_NCR_RADIUS_METERS and dist < best_dist:
                    best_dist = dist
                    best_in_region = (c_lat, c_lng, str(item.get("display_name") or cleaned))

            if best_in_region is not None:
                result = {
                    "query": cleaned,
                    "display_name": best_in_region[2],
                    "latitude": round(best_in_region[0], 6),
                    "longitude": round(best_in_region[1], 6),
                    "source": "nominatim",
                    "is_fallback": False,
                    "accuracy": "nominatim",
                    "cached": False,
                    "warning": None,
                }
                _store_cached_result(norm_query, result)
                return result

            if candidates:
                # Nominatim found matches, all outside Greater Noida / NCR
                area_match = _match_area_centroid(norm_query)
                if not area_match:
                    raise InvalidDestinationError(
                        "Destination could not be located in Greater Noida. Please enter a Greater Noida sector, market, or landmark."
                    )
                nominatim_failed_reason = "Nominatim returned out-of-region coordinates; using Greater Noida area reference."
            else:
                nominatim_failed_reason = "Nominatim returned no matching address."
        except InvalidDestinationError:
            raise
        except httpx.TimeoutException:
            nominatim_failed_reason = "Geocoding request timed out."
        except httpx.HTTPError:
            nominatim_failed_reason = "Geocoding service temporarily unavailable."
        except Exception:
            nominatim_failed_reason = "Geocoding lookup failed."
    else:
        nominatim_failed_reason = "Live geocoding bypassed."

    # Fallback ONLY when appropriate and ALWAYS explicitly marked is_fallback=True
    area_match = _match_area_centroid(norm_query)
    if area_match is not None:
        f_lat, f_lng, f_name, is_specific = area_match
        source = "area_centroid_fallback" if is_specific else "greater_noida_centroid_fallback"
        return {
            "query": cleaned,
            "display_name": f_name,
            "latitude": f_lat,
            "longitude": f_lng,
            "source": source,
            "is_fallback": True,
            "accuracy": "approximate_area",
            "cached": False,
            "warning": (
                f"{nominatim_failed_reason} Using approximate Greater Noida area centroid for '{f_name}'."
            ),
        }

    # If the user entered plausible place cues (e.g., "Sector Zeta Market") and Nominatim errored/timed out,
    # fall back to Greater Noida center with an explicit warning.
    if _PLACE_CUE_RE.search(cleaned) and nominatim_failed_reason != "Nominatim returned no matching address.":
        return {
            "query": cleaned,
            "display_name": f"{cleaned} (Greater Noida approximate center)",
            "latitude": GREATER_NOIDA_CENTER[0],
            "longitude": GREATER_NOIDA_CENTER[1],
            "source": "greater_noida_centroid_fallback",
            "is_fallback": True,
            "accuracy": "approximate_area",
            "cached": False,
            "warning": (
                f"{nominatim_failed_reason} Using Greater Noida center fallback coordinates."
            ),
        }

    raise InvalidDestinationError(
        "Destination not recognized in Greater Noida. Try a landmark or sector like Pari Chowk, Alpha 1, or Knowledge Park II."
    )
