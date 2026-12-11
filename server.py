"""
夜更かしビデオ ― FANZA Webサービス（DMM API）中継サーバー（FastAPI）

- GET /api/items?keyword=&offset=&hits=&sort=&period=&floor=
    sort  : rank（人気）/ date（新着）/ review（高評価）/ -price（安い順）/ price（高い順）。それ以外は rank
    period: month なら直近30日（gte_date を付ける）。all・未指定・それ以外は期間を絞らない
    floor : ""（すべて＝動画全体）/ videoa（ビデオ）/ videoc（素人）/ anime（アニメ）。それ以外は ""
    DMM API（https://api.dmm.com/affiliate/v3/ItemList）へ中継し、表示に必要な事実データだけを返す。
    api_id は .env の DMM_API_ID から読み、ブラウザには一切出さない。
    非同意・違法行為・極端な暴力・未成年を連想させる語を含む作品は、ここで除外する（NG_WORDS）。
    除外で hits 件に足りなくなったら、続きの offset を追加で取得して補充する（1回あたり最大 UPSTREAM_MAX_REQUESTS 回）。
    次に読むべき位置を next_offset で返す（結果の終わりなら null）。
    各作品には、DMM公式のサンプル動画プレイヤーURL（sampleMovieURL の最大サイズ）を sample_movie として付ける。
    動画は中継しない（DMM API が返した公式プレイヤーのURLをそのまま渡し、ブラウザが直接読み込む）。
- GET /api/health  … 動作確認（api_id の中身は返さない）
- GET /api/image-proxy?url=…  … 3D表示用のパッケージ画像の透過中継（CORS対策）
    受け付けるのは https://pics.dmm.co.jp/ と https://p.dmm.co.jp/ の画像だけ（SSRF・オープンプロキシ対策）。
    画像はディスクに保存せず、加工・リサイズ・トリミングもせず、元の Content-Type のままストリームで返す。
    .env の ENABLE_IMAGE_PROXY=false で止められる（止めると3Dのケースはレトロケースで表示される）。
- ローカル確認用に、トップページ（index.html）と 3D店舗（store/）も配信する（.env や server.py は配信しない）。

起動（ローカル）:  python server.py   →  http://localhost:8000
起動（Render）  :  uvicorn server:app --host 0.0.0.0 --port $PORT
"""

import asyncio
import ipaddress
import os
import re
import socket
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from urllib.parse import urljoin, urlsplit

import httpx
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from starlette.background import BackgroundTask

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

# ---- DMM API（固定。任意のURLは中継しない＝オープンプロキシにならない） ----
DMM_ENDPOINT = "https://api.dmm.com/affiliate/v3/ItemList"
DMM_API_ID = os.getenv("DMM_API_ID", "").strip()
# APIリクエスト専用のアフィリエイトID（末尾 990〜999）。api_id と同じく、ブラウザへのレスポンスには出さない
DMM_AFFILIATE_ID = os.getenv("DMM_AFFILIATE_ID", "").strip() or "3939wars5457-990"


def dmm_url(name: str) -> str:
    """ItemList と同じ場所にある DMM API v3 の各エンドポイント（FloorList / ActressSearch / GenreSearch など）"""
    return DMM_ENDPOINT.rsplit("/", 1)[0] + "/" + name
FIXED_PARAMS = {"site": "FANZA", "service": "digital", "output": "json"}  # service は常に digital（動画）
SORTS = ("rank", "date", "review", "-price", "price")   # これ以外は rank にする
FLOORS = ("", "videoa", "videoc", "anime")              # "" は floor を付けない（動画全体）。これ以外は ""（"all" も ""）
ARTICLES = ("genre", "maker", "series", "author", "actress")  # ItemList の article（id で絞り込む）
PERIODS = ("all", "month")                              # month は直近30日。これ以外は all
try:
    JST = ZoneInfo("Asia/Tokyo")
except (ZoneInfoNotFoundError, ValueError):  # Windows で tzdata が入っていないときなど：日本は夏時間が無いので UTC+9 固定で同じ
    JST = timezone(timedelta(hours=9))


class TTLCache:
    """有効期限つきのメモリキャッシュ（期限切れは読むときに捨てる。上限を超えたら古いものから捨てる）"""

    def __init__(self, ttl: int, maxsize: int = 300):
        self.ttl, self.maxsize, self.d = min(ttl, CACHE_TTL_MAX), maxsize, {}

    def get(self, key):
        v = self.d.get(key)
        if v is None:
            return None
        if time.time() - v[0] >= self.ttl:
            self.d.pop(key, None)
            return None
        return v[1]

    def set(self, key, value):
        self.d[key] = (time.time(), value)
        if len(self.d) > self.maxsize:
            for k in sorted(self.d, key=lambda k: self.d[k][0])[: len(self.d) - self.maxsize]:
                self.d.pop(k, None)


def query_options(sort: str, period: str, floor: str) -> dict:
    """並び順・期間・フロアを、許可した値だけに直す（不正な値は安全な既定値に）"""
    sort = sort if sort in SORTS else "rank"
    period = period if period in PERIODS else "all"
    floor = floor if floor in FLOORS else ""  # "all" などは "" （動画全体）
    gte_date = (datetime.now(JST) - timedelta(days=30)).strftime("%Y-%m-%dT00:00:00") if period == "month" else ""
    return {"sort": sort, "period": period, "floor": floor, "gte_date": gte_date}


def dmm_params(opts: dict) -> dict:
    """DMM API に渡す並び順・フロア・期間のパラメータ"""
    q = {"sort": opts["sort"]}
    if opts["floor"]:
        q["floor"] = opts["floor"]
    if opts["gte_date"]:
        q["gte_date"] = opts["gte_date"]
    if opts.get("article") and opts.get("article_id"):
        q["article"] = opts["article"]
        q["article_id"] = opts["article_id"]
    return q

API_TIMEOUT = float(os.getenv("API_TIMEOUT", "15"))
DMM_MAX_OFFSET = 50000  # DMM API の offset の上限
# 1回の /api/items で DMM API を呼ぶ最大回数（除外で減った分の補充を含む。無限ループ防止のため 1〜5 に制限）
UPSTREAM_MAX_REQUESTS = min(5, max(1, int(os.getenv("UPSTREAM_MAX_REQUESTS", "4"))))
CACHE_TTL_MAX = 10800  # どのキャッシュも最大3時間まで
CACHE_TTL = min(CACHE_TTL_MAX, max(1, int(os.getenv("CACHE_TTL", "600"))))  # 作品一覧を使い回す秒数（DMM APIへの負荷を減らす）
MASTER_MAX_PAGES = min(10, max(1, int(os.getenv("MASTER_MAX_PAGES", "5"))))  # ジャンル等のマスタは100件×この回数まで取得
DEFAULT_ORIGINS = "http://localhost:8000,http://127.0.0.1:8000,https://ippo100-bit.github.io"
ALLOWED_ORIGINS = [o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", DEFAULT_ORIGINS).split(",") if o.strip()]
# ---- 画像の透過中継（3D表示用） ----
ENABLE_IMAGE_PROXY = os.getenv("ENABLE_IMAGE_PROXY", "true").strip().lower() in ("1", "true", "yes", "on")
IMAGE_PREFIXES = ("https://pics.dmm.co.jp/", "https://p.dmm.co.jp/")  # この2つで始まるURLだけを中継する
IMAGE_TYPES = ("image/jpeg", "image/png", "image/webp", "image/gif")
IMAGE_MAX_BYTES = 10 * 1024 * 1024   # 1枚あたりの上限（パッケージ画像としては十分に大きい値）
IMAGE_CACHE_CONTROL = "public, max-age=86400"  # ブラウザに1日キャッシュさせる（サーバーには保存しない）

# ローカル確認用にトップページと3D店舗も配信するか（Render では false にして API だけにする）
SERVE_STATIC = os.getenv("SERVE_STATIC", "true").strip().lower() in ("1", "true", "yes", "on")
HOST = os.getenv("HOST", "127.0.0.1")
PORT = int(os.getenv("PORT", "8000"))

# ---- 除外ワード（タイトル・ジャンル・シリーズ名で判定。表記ゆれ対策に NFKC 正規化・小文字化してから照合） ----
# 「本当に危険なもの」だけに絞っている。制服・コスプレ・不倫など、成人同士の一般的なシチュエーションは除外しない
NG_WORDS = [
    # 非同意（同意のない性行為）
    "レイプ", "れいぷ", "強姦", "輪姦", "凌辱", "陵辱", "強制", "無理やり", "無理矢理", "犯され", "犯す",
    "夜這い", "寝込み", "睡眠", "昏睡", "泥酔", "酩酊", "催眠", "洗脳", "媚薬", "クスリ",
    # 現実では違法な行為（痴漢・盗撮・拉致監禁など）
    "痴漢", "盗撮", "隠し撮り", "のぞき", "覗き", "拉致", "誘拐", "監禁", "脅迫",
    # 極端な暴力
    "暴行", "暴力", "虐待", "拷問", "鬼畜", "首絞め", "窒息",
    # 未成年を連想させるもの（出演者が成人でも、未成年として描く作品は除外）
    "ロリ", "少女", "幼女", "幼児", "児童", "未成年", "小学", "中学", "女子校生", "女子高生", "jk", "jc", "ランドセル", "園児",
]
NG_WORDS += [w.strip() for w in os.getenv("NG_WORDS_EXTRA", "").split(",") if w.strip()]
NG_WORDS = [unicodedata.normalize("NFKC", w).lower() for w in NG_WORDS]
# 伏せ字（例：レ●プ、痴●、強●）
MASK = r"[●○◯〇×✕✖*＊・?]"
NG_PATTERNS = [re.compile(p) for p in (
    rf"レ{MASK}+プ", rf"痴{MASK}", rf"凌{MASK}", rf"陵{MASK}", rf"強{MASK}", rf"犯{MASK}", rf"催{MASK}", rf"盗{MASK}",
    rf"監{MASK}", rf"輪{MASK}", rf"{MASK}姦",
)]


def normalize(text: str) -> str:
    return unicodedata.normalize("NFKC", str(text or "")).lower()


# 「美少女」はFANZAで成人の出演者に広く使われる表記のため、これ単体では除外しない（除外したい場合は NG_WORDS_EXTRA に追加）
ALLOW_PHRASES = [normalize(w) for w in os.getenv("NG_ALLOW", "美少女").split(",") if w.strip()]


def is_ng(text: str) -> bool:
    t = normalize(text)
    for a in ALLOW_PHRASES:
        t = t.replace(a, "")
    return any(w in t for w in NG_WORDS) or any(p.search(t) for p in NG_PATTERNS)


def error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


def names(info: dict, key: str) -> list:
    """iteminfo の [{id, name}]（同じ名前は1つに。id は文字列）"""
    out = []
    for x in info.get(key) or []:
        if isinstance(x, dict) and x.get("name") and x["name"] not in [o["name"] for o in out]:
            o = {"name": str(x["name"])}
            if x.get("id") not in (None, ""):
                o["id"] = str(x["id"])
            out.append(o)
    return out


def id_names(info: dict, key: str) -> list:
    """詳細画面・絞り込み用：[{"id": "...", "name": "..."}]（id の無いものは除く）"""
    return [{"id": x["id"], "name": x["name"]} for x in names(info, key) if x.get("id")]


def image_https(url) -> str:
    """公式画像（パッケージ・サンプル場面写・女優の顔写真）のURLだけ、http:// を https:// に直す。それ以外の形は空にする"""
    if not isinstance(url, str):
        return ""
    if url.startswith("http://"):
        url = "https://" + url[len("http://"):]
    return url if url.startswith("https://") else ""


def affiliate_url(url) -> str:
    """affiliateURL は1文字も変えずにそのまま返す（http(s) 以外の形のときだけ空にする）"""
    return url if isinstance(url, str) and url.startswith(("https://", "http://")) else ""


def sample_images(item: dict) -> dict:
    """サンプル場面写（加工しない公式画像）。大きい sample_l を優先し、無ければ sample_s"""
    s = item.get("sampleImageURL") or {}
    out = {}
    for k in ("sample_l", "sample_s"):
        imgs = ((s.get(k) or {}) if isinstance(s, dict) else {}).get("image") or []
        urls = [u for u in (image_https(x) for x in imgs if isinstance(x, str)) if u]
        if urls:
            out[k] = {"image": urls[:30]}
    return out


SIZE_KEY = re.compile(r"^size_(\d{2,4})_(\d{2,4})$")
VIDEO_HOSTS = ("dmm.co.jp", "dmm.com")


def dmm_video_url_ok(url) -> bool:
    """https で、ホストが dmm.co.jp / dmm.com（サブドメイン含む）のURLだけを許可する（javascript: や外部ドメインは不可）"""
    if not isinstance(url, str) or len(url) > 2048 or not url.startswith("https://"):
        return False
    if any(c.isspace() or ord(c) < 0x20 for c in url) or "\\" in url:
        return False
    try:
        u = urlsplit(url)
        port = u.port
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    return (u.scheme == "https" and u.username is None and u.password is None and port in (None, 443)
            and any(host == h or host.endswith("." + h) for h in VIDEO_HOSTS))


def sample_movie(item: dict):
    """sampleMovieURL から、いちばん大きいサイズの公式プレイヤーURLと幅・高さを取り出す（無ければ None）"""
    sm = item.get("sampleMovieURL")
    if not isinstance(sm, dict):
        return None
    sized, unsized = [], []
    for key, url in sm.items():
        if not dmm_video_url_ok(url):
            continue
        m = SIZE_KEY.match(str(key))
        if m:
            sized.append((int(m.group(1)), int(m.group(2)), url))
        else:
            unsized.append(url)
    if sized:
        w, h, url = max(sized, key=lambda s: (s[0] * s[1], s[0]))
        return {"url": url, "width": w, "height": h}
    if unsized:  # キー名からサイズが分からないときは 16:9
        return {"url": unsized[0], "width": 640, "height": 360}
    return None


def fmt_volume(v) -> str:
    """収録時間を「128分」の形に（DMM API の値は分の数字、または HH:MM:SS）"""
    s = str(v or "").strip()
    if re.fullmatch(r"\d+", s):
        return f"{int(s)}分"
    m = re.fullmatch(r"(\d+):(\d{1,2}):(\d{1,2})", s)
    if m:
        return f"{int(m[1]) * 60 + int(m[2])}分"
    return s or None


def fmt_price(prices) -> str:
    """価格表示（例：2480 → 2,480円、300~ → 300円〜）。無ければ None"""
    s = str((prices or {}).get("price") or "").strip() if isinstance(prices, dict) else ""
    m = re.fullmatch(r"(\d+)\s*([~〜])?", s)
    if not m:
        return None
    return f"{int(m[1]):,}円" + ("〜" if m[2] else "")


def slim(item: dict):
    """表示に使う事実データ・公式画像（パッケージ・サンプル場面写）・公式サンプル動画のプレイヤーURLだけを残す（説明文は返さない）。
    review_average / review_count も返すが、画面には表示しない（ユーザーレビューは表示しない方針）"""
    if not isinstance(item, dict) or not item.get("title"):
        return None
    info = item.get("iteminfo") or {}
    img = item.get("imageURL") or {}
    return {
        "content_id": str(item.get("content_id") or ""),
        "product_id": str(item.get("product_id") or ""),
        "maker_product": str(item.get("maker_product") or ""),
        "title": str(item["title"]),
        "volume": str(item.get("volume") or ""),
        "date": str(item.get("date") or ""),
        "floor_code": str(item.get("floor_code") or "") or None,
        "affiliateURL": affiliate_url(item.get("affiliateURL")),   # 無改変
        "imageURL": {k: image_https(img.get(k)) for k in ("list", "small", "large") if image_https(img.get(k))},
        "sampleImageURL": sample_images(item),                     # {"sample_l": {"image": [...]}, ...}（加工しない公式画像）
        "iteminfo": {k: names(info, k) for k in ("genre", "series", "maker", "actress", "director", "label", "author")},
        "sample_movie": sample_movie(item),   # 公式プレイヤーURL（中継しない）。無ければ null
        # ---- 詳細画面用（上の iteminfo などから作る平らな項目。無ければ null / []）----
        "date_display": date_display(item.get("date")),   # 例：2024.11.15（date は元の形式のまま）
        "year": (date_display(item.get("date")) or "")[:4] or None,
        "volume_display": fmt_volume(item.get("volume")),  # 例：128分
        "maker": first_name(info, "maker"),
        "director": first_name(info, "director"),
        "actresses": id_names(info, "actress"),   # [{"id": "...", "name": "..."}]
        "authors": id_names(info, "author"),
        "genres": id_names(info, "genre"),
        "makers": id_names(info, "maker"),
        "series": id_names(info, "series"),
        "price": fmt_price(item.get("prices")),            # 例：2,480円 / 300円〜
        "review_average": review_num(item, "average", float),
        "review_count": review_num(item, "count", int),
    }


def date_display(v):
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(v or ""))
    return f"{m[1]}.{m[2]}.{m[3]}" if m else None


def first_name(info: dict, key: str):
    n = names(info, key)
    return n[0]["name"] if n else None


def review_num(item: dict, key: str, cast):
    r = item.get("review")
    try:
        return cast(r[key]) if isinstance(r, dict) and r.get(key) not in (None, "") else None
    except (TypeError, ValueError):
        return None


def blocked(item: dict) -> bool:
    info = item["iteminfo"]
    parts = [item["title"]] + [g["name"] for g in info["genre"]] + [s["name"] for s in info["series"]]
    return any(is_ng(p) for p in parts)


def tail_excluded(raw_item: dict, seen: set) -> bool:
    """棚に出さない作品か（データ不足・NG・取得済みと重複）"""
    x = slim(raw_item)
    return not x or blocked(x) or bool(x["content_id"] and x["content_id"] in seen)


app = FastAPI(title="夜更かしビデオ API中継", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,   # 既定：ローカル と https://ippo100-bit.github.io
    allow_methods=["GET"],
    allow_headers=["Accept"],
    max_age=600,
)


@app.exception_handler(RequestValidationError)
async def on_validation_error(request: Request, exc: RequestValidationError):
    return error(400, "bad_request", "パラメータの形式が正しくありません（hits は1〜100、offset は1〜50000）")


_cache: dict = {}


class UpstreamError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


async def dmm_item_list(client: httpx.AsyncClient, keyword: str, offset: int, hits: int, opts: dict) -> dict:
    """DMM API を1回呼んで result を返す。失敗したら UpstreamError（api_id はメッセージに出さない）"""
    params = {"api_id": DMM_API_ID, "affiliate_id": DMM_AFFILIATE_ID, **FIXED_PARAMS, "hits": hits, "offset": offset, **dmm_params(opts)}
    if keyword:
        params["keyword"] = keyword
    try:
        r = await client.get(DMM_ENDPOINT, params=params)
    except httpx.TimeoutException:
        raise UpstreamError(504, "upstream_timeout", "DMM API の応答がタイムアウトしました")
    except httpx.HTTPError:
        # 例外メッセージには api_id 入りのURLが含まれることがあるので、そのまま返さない
        raise UpstreamError(502, "upstream_unreachable", "DMM API に接続できませんでした")
    try:
        data = r.json()
    except ValueError:
        raise UpstreamError(502, "upstream_bad_response", f"DMM API の応答を読めませんでした（HTTP {r.status_code}）")
    result = data.get("result") if isinstance(data, dict) else None
    if r.status_code != 200 or not isinstance(result, dict) or str(result.get("status", "200")) != "200":
        msg = result.get("message") if isinstance(result, dict) else None
        msg = str(msg)[:200].replace(DMM_API_ID, "***") if msg else ""
        raise UpstreamError(502, "upstream_error", f"DMM API がエラーを返しました（HTTP {r.status_code}）{(' ' + msg) if msg else ''}")
    return result


@app.get("/api/items")
async def items(
    keyword: str = Query("", max_length=60),
    offset: int = Query(1, ge=1, le=50000),
    hits: int = Query(100, ge=1, le=100),
    sort: str = Query("rank", max_length=20),
    period: str = Query("", max_length=20),
    floor: str = Query("", max_length=20),
    article: str = Query("", max_length=20),
    article_id: str = Query("", max_length=20),
):
    if not DMM_API_ID:
        return error(503, "not_configured", "サーバーの .env に DMM_API_ID が設定されていません")
    opts = query_options(sort, period, floor)
    article, article_id = article.strip(), article_id.strip()
    if article or article_id:
        if article not in ARTICLES or not re.fullmatch(r"\d{1,12}", article_id):
            return error(400, "bad_article", "article（genre / maker / series / author / actress）と数字の article_id を指定してください")
        if not opts["floor"]:
            opts["floor"] = "videoa"  # floor なし（動画全体）で article を付けると DMM API がエラーになるため
    opts["article"], opts["article_id"] = article, article_id
    applied = {k: opts[k] for k in ("sort", "period", "floor", "gte_date", "article", "article_id")}
    keyword = keyword.strip()
    if keyword and is_ng(keyword):  # 除外ワードでの検索には何も返さない
        return {"result": {"status": 200, "result_count": 0, "total_count": 0, "first_position": offset, "next_offset": None, "items": [], "filtered": 0, "applied": applied}}

    key = (keyword, offset, hits, opts["sort"], opts["period"], opts["floor"], opts["gte_date"], article, article_id)
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return hit[1]

    # 除外で hits 件に足りなければ、続きの offset を追加で取得して補充する（最大 UPSTREAM_MAX_REQUESTS 回）
    kept, seen = [], set()
    filtered = scanned = calls = 0
    cur, next_offset, total, exhausted, partial = offset, offset, 0, False, False
    async with httpx.AsyncClient(timeout=API_TIMEOUT) as client:
        while len(kept) < hits and calls < UPSTREAM_MAX_REQUESTS and cur <= DMM_MAX_OFFSET:
            try:
                result = await dmm_item_list(client, keyword, cur, hits, opts)
            except UpstreamError as e:
                if calls == 0:
                    return error(e.status, e.code, e.message)
                partial = True  # 補充の途中で失敗したら、そこまでに集まった分を返す
                break
            calls += 1
            total = int(result.get("total_count") or 0)
            raw = result.get("items") or []
            first = int(result.get("first_position") or cur)
            next_offset = first
            for i, r in enumerate(raw):
                position = next_offset   # DMM API の並び順での位置（人気順なら順位）
                next_offset += 1  # この位置までは読んだ（次はここから）
                scanned += 1
                x = slim(r)
                if not x:
                    continue
                x["position"] = position
                if blocked(x):
                    filtered += 1
                    continue
                if x["content_id"] and x["content_id"] in seen:
                    continue
                seen.add(x["content_id"])
                kept.append(x)
                if len(kept) >= hits:
                    # 必要数に達した。読んだのが最後のページで、残りが全部除外対象なら「結果の終わり」とする
                    # （次の要求が空になり、「次の棚」が押せるのに何も無い、ということを防ぐ）
                    last_page = len(raw) < hits or first + len(raw) > total
                    if last_page and all(tail_excluded(t, seen) for t in raw[i + 1:]):
                        filtered += sum(1 for t in raw[i + 1:] if (y := slim(t)) and blocked(y))
                        scanned += len(raw) - (i + 1)
                        next_offset = first + len(raw)
                    break
            read_all = next_offset == first + len(raw)
            if read_all and (len(raw) < hits or next_offset > total):
                exhausted = True  # DMM API の結果の終わりまで読んだ
                break
            cur = next_offset

    body = {"result": {
        "status": 200,
        "result_count": len(kept),
        "total_count": total,                 # DMM API 上の件数（除外前）
        "first_position": offset,
        "next_offset": None if exhausted or next_offset > DMM_MAX_OFFSET else next_offset,
        "items": kept,
        "filtered": filtered,                 # 除外した件数
        "scanned": scanned,                   # 読んだ件数
        "upstream_requests": calls,           # DMM API を呼んだ回数
        "partial": partial,
        "applied": applied,                   # 実際に使った並び順・期間・フロア
    }}
    if partial:
        return body  # 途中で失敗した結果はキャッシュしない
    _cache[key] = (time.time(), body)
    if len(_cache) > 300:  # 古いものから捨てる
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:100]:
            _cache.pop(k, None)
    return body


def image_url_allowed(url: str) -> bool:
    """許可した2つのホストの https URL だけを通す（ユーザー名・ポート指定・別ホストは不可）"""
    if not isinstance(url, str) or len(url) > 2048 or not url.startswith(IMAGE_PREFIXES):
        return False
    try:
        u = urlsplit(url)
        port = u.port
    except ValueError:
        return False
    allowed_hosts = {urlsplit(p).hostname for p in IMAGE_PREFIXES}
    return (u.scheme == "https" and u.hostname in allowed_hosts and u.username is None
            and u.password is None and port in (None, 443) and "\\" not in url)


async def is_public_host(host: str) -> bool:
    """名前解決した結果がすべてグローバルIPか（プライベート・ループバック・リンクローカル等なら拒否）"""
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        return False
    addrs = {info[4][0] for info in infos}
    return bool(addrs) and all(ipaddress.ip_address(a.split("%")[0]).is_global for a in addrs)


_img_client = None


def image_client() -> httpx.AsyncClient:
    global _img_client
    if _img_client is None:
        _img_client = httpx.AsyncClient(timeout=httpx.Timeout(15.0), follow_redirects=False,
                                        limits=httpx.Limits(max_connections=20, max_keepalive_connections=10))
    return _img_client


@app.get("/api/image-proxy")
async def image_proxy(url: str = Query(..., max_length=2048)):
    if not ENABLE_IMAGE_PROXY:
        return error(404, "disabled", "画像の中継は無効になっています")
    if not image_url_allowed(url):
        return error(400, "bad_url", "許可されていない画像URLです")
    client = image_client()
    target = url
    for _ in range(4):  # リダイレクトは自前で追い、行き先も毎回チェックする（最大3回）
        if not await is_public_host(urlsplit(target).hostname):
            return error(403, "forbidden_host", "許可されていない接続先です")
        req = client.build_request("GET", target, headers={"Accept": ",".join(IMAGE_TYPES), "Accept-Encoding": "identity",
                                                           "User-Agent": "yofukashi-video-image-proxy"})
        try:
            r = await client.send(req, stream=True)
        except httpx.TimeoutException:
            return error(504, "upstream_timeout", "画像サーバーの応答がタイムアウトしました")
        except httpx.HTTPError:
            return error(502, "upstream_unreachable", "画像サーバーに接続できませんでした")
        if r.status_code in (301, 302, 303, 307, 308):
            nxt = urljoin(target, r.headers.get("location", ""))
            await r.aclose()
            if not image_url_allowed(nxt):
                return error(403, "forbidden_redirect", "許可されていない場所へのリダイレクトです")
            target = nxt
            continue
        break
    else:
        await r.aclose()
        return error(502, "too_many_redirects", "リダイレクトが多すぎます")

    ctype = r.headers.get("content-type", "")
    length = r.headers.get("content-length")
    if r.status_code != 200 or ctype.split(";")[0].strip().lower() not in IMAGE_TYPES or r.headers.get("content-encoding"):
        status = r.status_code
        await r.aclose()
        return error(404 if status == 404 else 502, "upstream_not_image", f"画像を取得できませんでした（HTTP {status}）")
    if length and length.isdigit() and int(length) > IMAGE_MAX_BYTES:
        await r.aclose()
        return error(502, "too_large", "画像が大きすぎます")

    async def body():
        sent = 0
        async for chunk in r.aiter_raw():  # 受け取ったバイト列をそのまま流す（デコード・加工なし）
            sent += len(chunk)
            if sent > IMAGE_MAX_BYTES:
                break
            yield chunk

    headers = {"Cache-Control": IMAGE_CACHE_CONTROL, "X-Content-Type-Options": "nosniff"}
    if length and length.isdigit():
        headers["Content-Length"] = length
    return StreamingResponse(body(), status_code=200, media_type=ctype, headers=headers, background=BackgroundTask(r.aclose))


# 3D店舗の最初の棚（ビデオ・人気順の最初の100件）。店舗の最初の要求と同じ条件にして、同じキャッシュを使う
WARM_PARAMS = {"keyword": "", "offset": 1, "hits": 100, "sort": "rank", "period": "", "floor": "videoa", "article": "", "article_id": ""}
_warm_lock = asyncio.Lock()


@app.get("/api/warm")
async def warm():
    """トップページの年齢確認を表示している間に呼ぶ：スリープ中のサーバーを起こし、店舗の最初の棚をサーバー側で
    取得・キャッシュしておく。作品データはブラウザに返さない（年齢確認の前に作品の情報を送らないため）"""
    if not DMM_API_ID:
        return {"ok": False, "configured": False}
    async with _warm_lock:  # 同時に何回呼ばれても、DMM API への取得は1回（2回目以降はキャッシュ）
        r = await items(**WARM_PARAMS)
    return {"ok": isinstance(r, dict) and "result" in r}


@app.get("/api/health")
async def health():
    return {"ok": True, "configured": bool(DMM_API_ID), "image_proxy": ENABLE_IMAGE_PROXY}  # api_id・affiliate_id は返さない


# ---- DMM API v3 の検索系（FloorList / ActressSearch / GenreSearch など）。api_id・affiliate_id はサーバーの中だけで使う ----
async def dmm_get(client: httpx.AsyncClient, name: str, params: dict) -> dict:
    """DMM API v3 を1回呼んで result を返す（hits は100まで）。失敗したら UpstreamError（api_id はメッセージに出さない）"""
    if "hits" in params:
        params["hits"] = min(100, max(1, int(params["hits"])))
    try:
        r = await client.get(dmm_url(name), params={"api_id": DMM_API_ID, "affiliate_id": DMM_AFFILIATE_ID, "output": "json", **params})
        data = r.json()
    except httpx.TimeoutException:
        raise UpstreamError(504, "upstream_timeout", "DMM API の応答がタイムアウトしました")
    except (httpx.HTTPError, ValueError):
        raise UpstreamError(502, "upstream_unreachable", "DMM API に接続できませんでした")
    result = data.get("result") if isinstance(data, dict) else None
    if r.status_code != 200 or not isinstance(result, dict) or str(result.get("status", "200")) != "200":
        raise UpstreamError(502, "upstream_error", f"DMM API がエラーを返しました（HTTP {r.status_code}）")
    return result


_floor_cache = TTLCache(CACHE_TTL_MAX, 4)


async def fanza_floor_ids(client: httpx.AsyncClient) -> dict:
    """FloorList から FANZA（一般の DMM.com ではない）の動画フロアの floor_id を引く：{"videoa": "43", ...}"""
    hit = _floor_cache.get("fanza")
    if hit is not None:
        return hit
    result = await dmm_get(client, "FloorList", {})
    ids = {}
    for site in result.get("site") or []:
        if not isinstance(site, dict) or not (site.get("code") == "FANZA" or site.get("name") == "FANZA"):
            continue
        for svc in site.get("service") or []:
            if not isinstance(svc, dict) or svc.get("code") != "digital":
                continue
            for fl in svc.get("floor") or []:
                if isinstance(fl, dict) and fl.get("code") in ("videoa", "videoc", "anime") and fl.get("id") not in (None, ""):
                    ids[fl["code"]] = str(fl["id"])
    if ids:
        _floor_cache.set("fanza", ids)
    return ids


# 女優の顔写真（ActressSearch）。顔写真は加工しない公式画像。ダミー画像（now_printing など）は null
_actress_cache = TTLCache(CACHE_TTL_MAX, 3000)
_actress_sem = asyncio.Semaphore(4)
ACTRESS_MAX_FETCH = 12
DUMMY_IMAGE = re.compile(r"now_?printing|noimage|no_image|nowprinting", re.I)


@app.get("/api/actresses")
async def actresses(ids: str = Query("", max_length=600)):
    id_list = []
    for x in ids.split(","):
        x = x.strip()
        if re.fullmatch(r"\d{1,12}", x) and x not in id_list:
            id_list.append(x)
    id_list = id_list[:30]
    got = {i: _actress_cache.get(i) for i in id_list}
    todo = [i for i in id_list if got[i] is None][:ACTRESS_MAX_FETCH]  # 1回に取りに行くのは12名まで

    async def one(client, i):
        async with _actress_sem:  # 同時に4件まで
            try:
                result = await asyncio.wait_for(dmm_get(client, "ActressSearch", {"actress_id": i}), 2.5)
            except Exception:
                return i, None  # 失敗はキャッシュしない（次の機会に取り直す）
        a = next((x for x in result.get("actress") or [] if isinstance(x, dict)), None)
        if not a:
            return i, {"name": None, "image_url": None}
        img = a.get("imageURL") or {}
        url = image_https(img.get("large")) or image_https(img.get("small"))
        return i, {"name": str(a.get("name") or "") or None, "image_url": None if (not url or DUMMY_IMAGE.search(url)) else url}

    if DMM_API_ID and todo:
        async with httpx.AsyncClient(timeout=2.5) as client:
            for i, v in await asyncio.gather(*(one(client, i) for i in todo)):
                if v is not None:
                    _actress_cache.set(i, v)
                    got[i] = v
    return {"actresses": [{"id": i, "name": (got[i] or {}).get("name"), "image_url": (got[i] or {}).get("image_url")} for i in id_list]}


# ジャンル・メーカー・シリーズ・作者のマスタ。DMM API には keyword が無いので、100件ずつ取ってサーバー側で絞り込む
MASTER_KINDS = {
    "genres": ("GenreSearch", "genre", "genre_id"),
    "makers": ("MakerSearch", "maker", "maker_id"),
    "series": ("SeriesSearch", "series", "series_id"),
    "authors": ("AuthorSearch", "author", "author_id"),
}
_master_cache = TTLCache(CACHE_TTL_MAX, 200)
KANA = str.maketrans({chr(c): chr(c - 0x60) for c in range(0x30A1, 0x30F7)})  # カタカナ → ひらがな


def norm_text(s: str) -> str:
    return unicodedata.normalize("NFKC", str(s or "")).lower().translate(KANA)


async def master_rows(kind: str, floor: str, initial: str) -> list:
    key = (kind, floor, initial)
    hit = _master_cache.get(key)
    if hit is not None:
        return hit
    api, list_key, id_key = MASTER_KINDS[kind]
    rows, seen = [], set()
    async with httpx.AsyncClient(timeout=API_TIMEOUT) as client:
        floor_id = (await fanza_floor_ids(client)).get(floor)
        if not floor_id:
            raise UpstreamError(502, "floor_not_found", "FANZA のフロアIDを解決できませんでした")
        offset = 1
        for _ in range(MASTER_MAX_PAGES):
            params = {"floor_id": floor_id, "hits": 100, "offset": offset}
            if initial:
                params["initial"] = initial
            result = await dmm_get(client, api, params)
            page = [x for x in result.get(list_key) or [] if isinstance(x, dict)]
            for x in page:
                i, name = str(x.get(id_key) or x.get("id") or ""), str(x.get("name") or "")
                if i and name and i not in seen:
                    seen.add(i)
                    rows.append({"id": i, "name": name, "ruby": str(x.get("ruby") or ""), "list_url": str(x.get("list_url") or "")})
            total = int(result.get("total_count") or 0)
            offset += len(page)
            if len(page) < 100 or offset > total:
                break
    _master_cache.set(key, rows)
    return rows


def master_rows_from_items(kind: str, floor: str) -> list:
    """API が使えないとき：取得済みの作品（キャッシュ）からユニークな一覧を作る"""
    key, rows, seen = MASTER_KINDS[kind][1], [], set()
    for ts, body in list(_cache.values()):
        if time.time() - ts < CACHE_TTL:
            for it in ((body or {}).get("result") or {}).get("items") or []:
                if floor and it.get("floor_code") and it["floor_code"] != floor:
                    continue
                for x in (it.get("iteminfo") or {}).get(key) or []:
                    if x.get("id") and x["id"] not in seen:
                        seen.add(x["id"])
                        rows.append({"id": x["id"], "name": x["name"], "ruby": "", "list_url": ""})
    return rows


@app.get("/api/masters/{kind}")
async def masters(
    kind: str,
    floor: str = Query("videoa", max_length=20),
    keyword: str = Query("", max_length=60),
    initial: str = Query("", max_length=2),
    hits: int = Query(30, ge=1, le=100),
    offset: int = Query(1, ge=1, le=50000),
):
    if kind not in MASTER_KINDS:
        return error(404, "not_found", "genres / makers / series / authors のどれかを指定してください")
    floor = floor if floor in ("videoa", "videoc", "anime") else "videoa"  # all などは videoa
    initial = initial if re.fullmatch(r"[ぁ-ゖ]", initial or "") else ""
    keyword = keyword.strip()
    source = "dmm"
    rows = None
    if DMM_API_ID:
        try:
            rows = await master_rows(kind, floor, initial)
        except UpstreamError:
            rows = None
    if rows is None:
        rows, source = master_rows_from_items(kind, floor), "items_cache"
    rows = [r for r in rows if not is_ng(r["name"])]  # 除外ワードに当たる名前は候補に出さない
    if keyword:
        if is_ng(keyword):
            rows = []
        else:
            kw = norm_text(keyword)
            rows = [r for r in rows if kw in norm_text(r["name"]) or (r["ruby"] and kw in norm_text(r["ruby"]))]
    total = len(rows)
    return {"result": {"kind": kind, "floor": floor, "total_count": total, "first_position": offset, "source": source,
                       "items": rows[offset - 1: offset - 1 + hits]}}


# ---- ローカル確認用の静的配信（決めたファイルだけ。.env / server.py などは配信しない） ----
ROOT_FILES = {"index.html"}
STORE_FILES = {"index.html", "style.css", "app.js", "config.js"}


def not_found():
    return error(404, "not_found", "見つかりません")


@app.get("/")
async def root():
    return FileResponse(BASE_DIR / "index.html") if SERVE_STATIC else not_found()


@app.get("/store")
async def store_redirect():
    return RedirectResponse("/store/") if SERVE_STATIC else not_found()


@app.get("/store/")
async def store_index():
    return FileResponse(BASE_DIR / "store" / "index.html") if SERVE_STATIC else not_found()


@app.get("/store/{name}")
async def store_file(name: str):
    if not SERVE_STATIC or name not in STORE_FILES:
        return not_found()
    return FileResponse(BASE_DIR / "store" / name)


@app.get("/{name}")
async def root_file(name: str):
    if not SERVE_STATIC or name not in ROOT_FILES:
        return not_found()
    return FileResponse(BASE_DIR / name)


if __name__ == "__main__":
    if not DMM_API_ID:
        print("※ .env に DMM_API_ID がありません。3D店舗は「見本の棚」で表示されます。")
    print(f"夜更かしビデオ: http://{'localhost' if HOST in ('127.0.0.1', '0.0.0.0') else HOST}:{PORT}")
    uvicorn.run(app, host=HOST, port=PORT)
