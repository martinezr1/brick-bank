import http.client
import io
import ipaddress
import json
import os
import socket
import ssl
import uuid
import urllib.error
import urllib.parse
import urllib.request
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Form
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import or_, text
from sqlalchemy.orm import Session
from PIL import Image

import models
import database

app = FastAPI(title="Brick Bank - LEGO Inventory")

models.Base.metadata.create_all(bind=database.engine)

# Migrate existing DBs that predate added columns
with database.engine.connect() as _conn:
    for ddl in [
        "ALTER TABLE lego_sets ADD COLUMN minifig_count INTEGER",
        "ALTER TABLE lego_sets ADD COLUMN image_url TEXT",
        "ALTER TABLE lego_sets ADD COLUMN retired BOOLEAN",
        "ALTER TABLE lego_sets ADD COLUMN exit_date TEXT",
        "ALTER TABLE lego_sets ADD COLUMN wishlist BOOLEAN NOT NULL DEFAULT 0",
        "ALTER TABLE lego_sets ADD COLUMN last_refreshed DATETIME",
    ]:
        try:
            _conn.execute(text(ddl))
            _conn.commit()
        except Exception:
            pass

UPLOAD_DIR = Path("/data/uploads")
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

THUMBNAIL_SIZE = (600, 600)
MAX_IMAGE_BYTES = 10 * 1024 * 1024
ALLOWED_FORMATS = {"JPEG", "PNG", "GIF", "WEBP"}
FORMAT_EXT = {"JPEG": ".jpg", "PNG": ".png", "GIF": ".gif", "WEBP": ".webp"}
Image.MAX_IMAGE_PIXELS = 50_000_000

REBRICKABLE_API_KEY = os.getenv("REBRICKABLE_API_KEY", "")
BRICKSET_API_KEY = os.getenv("BRICKSET_API_KEY", "")

LOOKUP_CACHE_FILE = Path("/data/lookup_cache.json")


def _load_lookup_cache() -> dict:
    try:
        return json.loads(LOOKUP_CACHE_FILE.read_text())
    except Exception:
        return {}


def _save_lookup_cache(cache: dict) -> None:
    try:
        tmp = LOOKUP_CACHE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(cache))
        tmp.replace(LOOKUP_CACHE_FILE)
    except Exception:
        pass


lookup_cache: dict = _load_lookup_cache()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:8083"],
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)


# --- Schemas ---

class LegoSetOut(BaseModel):
    id: int
    set_number: str
    name: str
    theme: Optional[str] = None
    year: Optional[int] = None
    piece_count: Optional[int] = None
    minifig_count: Optional[int] = None
    image_path: Optional[str] = None
    image_url: Optional[str] = None
    notes: str = ""
    quantity: int
    condition: str
    date_added: datetime
    active: bool
    retired: Optional[bool] = None
    exit_date: Optional[str] = None
    wishlist: bool = False
    last_refreshed: Optional[datetime] = None

    class Config:
        from_attributes = True


# --- Helpers ---

def _get_image_format(data: bytes) -> Optional[str]:
    try:
        fmt = Image.open(io.BytesIO(data)).format
        return fmt if fmt in ALLOWED_FORMATS else None
    except Exception:
        return None


def _resolve_safe(url: str):
    """
    Resolve hostname once and verify IP is not private to prevent SSRF.
    Returns (scheme, ip, port, path, hostname) or None if unsafe.
    """
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return None
        hostname = parsed.hostname
        if not hostname:
            return None
        ip = socket.gethostbyname(hostname)
        addr = ipaddress.ip_address(ip)
        if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_reserved:
            return None
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        path = parsed.path or "/"
        if parsed.query:
            path += "?" + parsed.query
        return (parsed.scheme, ip, port, path, hostname)
    except Exception:
        return None


def save_image(file: UploadFile) -> str:
    contents = file.file.read(MAX_IMAGE_BYTES + 1)
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image too large (max 10 MB)")
    fmt = _get_image_format(contents)
    if fmt is None:
        raise HTTPException(status_code=415, detail="Invalid or unsupported image format")
    filename = f"{uuid.uuid4().hex}{FORMAT_EXT[fmt]}"
    dest = UPLOAD_DIR / filename
    dest.write_bytes(contents)
    try:
        with Image.open(dest) as img:
            img.thumbnail(THUMBNAIL_SIZE, Image.LANCZOS)
            img.save(dest)
    except Image.DecompressionBombError:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=413, detail="Image dimensions too large")
    except Exception:
        pass
    return filename


def download_image(url: str) -> Optional[str]:
    dest = None
    try:
        current_url = url
        for _ in range(5):
            resolved = _resolve_safe(current_url)
            if resolved is None:
                return None
            scheme, ip, port, path, hostname = resolved
            raw = socket.create_connection((ip, port), timeout=8)
            if scheme == "https":
                ctx = ssl.create_default_context()
                sock = ctx.wrap_socket(raw, server_hostname=hostname)
                conn = http.client.HTTPSConnection(hostname, timeout=8)
            else:
                sock = raw
                conn = http.client.HTTPConnection(ip, timeout=8)
            conn.sock = sock
            conn.request("GET", path, headers={"User-Agent": "Mozilla/5.0", "Host": hostname})
            resp = conn.getresponse()
            if resp.status in (301, 302, 303, 307, 308):
                location = resp.getheader("Location")
                conn.close()
                if not location:
                    return None
                if location.startswith("/"):
                    current_url = f"{scheme}://{hostname}{location}"
                else:
                    current_url = location
                continue
            if resp.status != 200:
                conn.close()
                return None
            data = b""
            while chunk := resp.read(65536):
                data += chunk
                if len(data) > MAX_IMAGE_BYTES:
                    conn.close()
                    return None
            conn.close()
            break
        else:
            return None
        fmt = _get_image_format(data)
        if fmt is None:
            return None
        filename = f"{uuid.uuid4().hex}{FORMAT_EXT[fmt]}"
        dest = UPLOAD_DIR / filename
        dest.write_bytes(data)
        try:
            with Image.open(dest) as img:
                img.thumbnail(THUMBNAIL_SIZE, Image.LANCZOS)
                img.save(dest)
        except Image.DecompressionBombError:
            dest.unlink(missing_ok=True)
            return None
        except Exception:
            pass
        return filename
    except Exception:
        if dest and dest.exists():
            dest.unlink()
        return None


def _parse_exit_date(exit_date: Optional[str]) -> tuple[Optional[bool], Optional[str]]:
    """Returns (retired, exit_date_str) where exit_date_str is YYYY-MM-DD."""
    if not exit_date:
        return None, None
    try:
        exit_dt = datetime.fromisoformat(exit_date.replace("Z", "+00:00"))
        return exit_dt < datetime.now(timezone.utc), exit_dt.strftime("%Y-%m-%d")
    except Exception:
        return None, None


def brickset_get_sets(params_dict: dict) -> dict:
    if not BRICKSET_API_KEY:
        return {}
    url = (
        "https://brickset.com/api/v3.asmx/getSets"
        f"?apiKey={urllib.parse.quote(BRICKSET_API_KEY)}"
        f"&userHash="
        f"&params={urllib.parse.quote(json.dumps(params_dict))}"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "BrickBank/1.0", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read())
    except Exception:
        return {}


def rebrickable_get(path: str) -> dict:
    if not REBRICKABLE_API_KEY:
        raise HTTPException(status_code=503, detail="Rebrickable API key not configured. Set REBRICKABLE_API_KEY in .env")
    url = f"https://rebrickable.com/api/v3/{path.lstrip('/')}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "BrickBank/1.0",
            "Authorization": f"key {REBRICKABLE_API_KEY}",
            "Accept": "application/json",
        }
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise HTTPException(status_code=404, detail="Set not found on Rebrickable")
        raise HTTPException(status_code=502, detail=f"Rebrickable API error: {e.code}")
    except Exception as e:
        raise HTTPException(status_code=502, detail="Failed to reach Rebrickable API")


# --- Inventory endpoints ---

@app.get("/api/inventory", response_model=list[LegoSetOut])
def list_inventory(db: Session = Depends(database.get_db)):
    return (
        db.query(models.LegoSet)
        .filter(models.LegoSet.active == True, models.LegoSet.wishlist != True)
        .order_by(models.LegoSet.date_added.desc())
        .all()
    )


@app.get("/api/wishlist", response_model=list[LegoSetOut])
def list_wishlist(db: Session = Depends(database.get_db)):
    return (
        db.query(models.LegoSet)
        .filter(models.LegoSet.active == True, models.LegoSet.wishlist == True)
        .order_by(
            text("exit_date IS NULL"),   # NULLs last
            models.LegoSet.exit_date.asc(),
        )
        .all()
    )


@app.post("/api/inventory", response_model=LegoSetOut)
async def add_to_inventory(
    set_number: str = Form(...),
    name: str = Form(...),
    theme: Optional[str] = Form(None),
    year: Optional[int] = Form(None),
    piece_count: Optional[int] = Form(None),
    minifig_count: Optional[int] = Form(None),
    notes: str = Form(""),
    quantity: int = Form(1),
    condition: str = Form("sealed"),
    retired: Optional[bool] = Form(None),
    exit_date: Optional[str] = Form(None),
    wishlist: bool = Form(False),
    image_url: Optional[str] = Form(None),
    image: Optional[UploadFile] = File(None),
    db: Session = Depends(database.get_db),
):
    image_path = None
    if image and image.filename:
        image_path = save_image(image)
    elif image_url:
        image_path = download_image(image_url)

    item = models.LegoSet(
        set_number=set_number.strip(),
        name=name.strip(),
        theme=theme or None,
        year=year,
        piece_count=piece_count,
        minifig_count=minifig_count,
        notes=notes,
        quantity=max(1, quantity),
        condition=condition,
        retired=retired,
        exit_date=exit_date,
        wishlist=wishlist,
        image_path=image_path,
        image_url=image_url or None,
        date_added=datetime.now(timezone.utc),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@app.delete("/api/inventory/{item_id}")
def remove_from_inventory(item_id: int, db: Session = Depends(database.get_db)):
    item = db.query(models.LegoSet).filter(models.LegoSet.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Set not found")
    if item.quantity > 1:
        item.quantity -= 1
        db.commit()
        return {"ok": True, "quantity": item.quantity}
    item.active = False
    db.commit()
    return {"ok": True, "quantity": 0}


@app.patch("/api/inventory/{item_id}", response_model=LegoSetOut)
async def update_inventory_item(
    item_id: int,
    set_number: Optional[str] = Form(None),
    name: Optional[str] = Form(None),
    theme: Optional[str] = Form(None),
    year: Optional[int] = Form(None),
    piece_count: Optional[int] = Form(None),
    minifig_count: Optional[int] = Form(None),
    notes: Optional[str] = Form(None),
    quantity: Optional[int] = Form(None),
    condition: Optional[str] = Form(None),
    image: Optional[UploadFile] = File(None),
    db: Session = Depends(database.get_db),
):
    item = db.query(models.LegoSet).filter(models.LegoSet.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Set not found")
    if set_number is not None:
        item.set_number = set_number.strip()
    if name is not None:
        item.name = name.strip()
    if theme is not None:
        item.theme = theme or None
    if year is not None:
        item.year = year
    if piece_count is not None:
        item.piece_count = piece_count
    if minifig_count is not None:
        item.minifig_count = minifig_count
    if notes is not None:
        item.notes = notes
    if quantity is not None:
        item.quantity = max(1, quantity)
    if condition is not None:
        item.condition = condition
    if image and image.filename:
        item.image_path = save_image(image)
    db.commit()
    db.refresh(item)
    return item


# --- Wishlist / move endpoint ---

@app.post("/api/inventory/{item_id}/move-to-collection", response_model=LegoSetOut)
def move_to_collection(item_id: int, db: Session = Depends(database.get_db)):
    item = db.query(models.LegoSet).filter(models.LegoSet.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Set not found")
    item.wishlist = False
    db.commit()
    db.refresh(item)
    return item


# --- Refresh metadata endpoint ---

@app.post("/api/inventory/{item_id}/refresh", response_model=LegoSetOut)
def refresh_inventory_item(item_id: int, db: Session = Depends(database.get_db)):
    item = db.query(models.LegoSet).filter(models.LegoSet.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Set not found")
    bs_data = brickset_get_sets({"setNumber": item.set_number, "pageSize": 1})
    bs_sets = bs_data.get("sets", [])
    if not bs_sets:
        raise HTTPException(status_code=404, detail="Set not found on Brickset")
    retired, exit_date = _parse_exit_date(bs_sets[0].get("exitDate"))
    item.retired = retired
    item.exit_date = exit_date
    item.last_refreshed = datetime.now(timezone.utc)
    db.commit()
    db.refresh(item)
    return item


# --- Lookup endpoints ---

@app.get("/api/lookup/set")
def lookup_set(set_num: str):
    q = set_num.strip()
    # Rebrickable uses "75192-1" format; add suffix if missing
    normalized = q if "-" in q else f"{q}-1"

    cache_key = f"set:{normalized}"
    if cache_key in lookup_cache:
        return lookup_cache[cache_key]

    data = rebrickable_get(f"/lego/sets/{urllib.parse.quote(normalized)}/")

    theme_name = None
    if data.get("theme_id"):
        try:
            theme_data = rebrickable_get(f"/lego/themes/{data['theme_id']}/")
            theme_name = theme_data.get("name")
        except Exception:
            pass

    retired, exit_date = None, None
    try:
        bs_data = brickset_get_sets({"setNumber": normalized, "pageSize": 1})
        bs_sets = bs_data.get("sets", [])
        if bs_sets:
            retired, exit_date = _parse_exit_date(bs_sets[0].get("exitDate"))
    except Exception:
        pass

    result = {
        "set_num": data.get("set_num"),
        "name": data.get("name"),
        "year": data.get("year"),
        "theme": theme_name,
        "theme_id": data.get("theme_id"),
        "num_parts": data.get("num_parts"),
        "num_minifigs": data.get("num_minifigs"),
        "image_url": data.get("set_img_url"),
        "set_url": data.get("set_url"),
        "retired": retired,
        "exit_date": exit_date,
    }
    lookup_cache[cache_key] = result
    _save_lookup_cache(lookup_cache)
    return result


@app.get("/api/lookup/search")
def search_sets(q: str):
    q = q.strip()
    if not q:
        return {"results": [], "count": 0}

    cache_key = f"search:{q.lower()}"
    if cache_key in lookup_cache:
        return lookup_cache[cache_key]

    data = rebrickable_get(
        f"/lego/sets/?search={urllib.parse.quote(q)}&ordering=-year&page_size=12"
    )

    results = [
        {
            "set_num": s.get("set_num"),
            "name": s.get("name"),
            "year": s.get("year"),
            "theme_id": s.get("theme_id"),
            "num_parts": s.get("num_parts"),
            "image_url": s.get("set_img_url"),
        }
        for s in data.get("results", [])
    ]

    result = {"results": results, "count": data.get("count", 0)}
    # Don't persist search results to cache — they should stay fresh
    return result


@app.get("/api/lookup/barcode")
def lookup_barcode(code: str):
    if not BRICKSET_API_KEY:
        raise HTTPException(status_code=503, detail="Brickset API key not configured. Add BRICKSET_API_KEY to .env")

    cache_key = f"barcode:{code}"
    if cache_key in lookup_cache:
        return lookup_cache[cache_key]

    params = json.dumps({"query": code, "pageSize": 1})
    url = (
        "https://brickset.com/api/v3.asmx/getSets"
        f"?apiKey={urllib.parse.quote(BRICKSET_API_KEY)}"
        f"&userHash="
        f"&params={urllib.parse.quote(params)}"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "BrickBank/1.0", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read())
    except Exception:
        raise HTTPException(status_code=502, detail="Failed to reach Brickset API")

    sets = data.get("sets", [])
    if not sets:
        raise HTTPException(status_code=404, detail="No set found for this barcode")

    s = sets[0]
    image = s.get("image") or {}
    retired, exit_date = _parse_exit_date(s.get("exitDate"))
    result = {
        "set_num": f"{s.get('number')}-{s.get('numberVariant', 1)}",
        "name": s.get("name"),
        "year": s.get("year"),
        "theme": s.get("theme"),
        "num_parts": s.get("pieces"),
        "image_url": image.get("thumbnailURL") if isinstance(image, dict) else None,
        "retired": retired,
        "exit_date": exit_date,
    }
    lookup_cache[cache_key] = result
    _save_lookup_cache(lookup_cache)
    return result


@app.get("/api/status")
def status():
    return {
        "rebrickable_configured": bool(REBRICKABLE_API_KEY),
        "brickset_configured": bool(BRICKSET_API_KEY),
    }


# --- Background wishlist refresh ---

def _do_refresh_stale_wishlist() -> int:
    cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    db = database.SessionLocal()
    refreshed = 0
    try:
        stale = (
            db.query(models.LegoSet)
            .filter(
                models.LegoSet.active == True,
                models.LegoSet.wishlist == True,
                or_(
                    models.LegoSet.last_refreshed == None,
                    models.LegoSet.last_refreshed < cutoff,
                ),
            )
            .all()
        )
        for item in stale:
            try:
                bs_data = brickset_get_sets({"setNumber": item.set_number, "pageSize": 1})
                bs_sets = bs_data.get("sets", [])
                if bs_sets:
                    retired, exit_date = _parse_exit_date(bs_sets[0].get("exitDate"))
                    item.retired = retired
                    item.exit_date = exit_date
                    item.last_refreshed = datetime.now(timezone.utc)
                    db.commit()
                    refreshed += 1
                    time.sleep(1)  # gentle rate limit between Brickset calls
            except Exception:
                pass
    finally:
        db.close()
    return refreshed


def _wishlist_refresh_loop():
    time.sleep(10)  # wait for server to finish starting
    while True:
        try:
            _do_refresh_stale_wishlist()
        except Exception:
            pass
        time.sleep(86400)  # check once a day; acts within 1 day of 7-day threshold


@app.on_event("startup")
def start_wishlist_refresh_thread():
    t = threading.Thread(target=_wishlist_refresh_loop, daemon=True)
    t.start()


# --- Static files (must come last so API routes take priority) ---

app.mount("/uploads", StaticFiles(directory="/data/uploads"), name="uploads")
app.mount("/", StaticFiles(directory="/app/frontend", html=True), name="frontend")
