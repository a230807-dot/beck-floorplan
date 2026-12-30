#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
貝克室內裝修｜工地戰情室（內網版 v1）

只用 Python 內建模組，不需要安裝任何套件。
執行：python3 server.py           （會自動打開瀏覽器）
      python3 server.py --no-browser
"""
import csv
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import socket
import sqlite3
import sys
import threading
import time
import webbrowser
import zipfile
from datetime import date, datetime, timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
# Mac 雙擊啟動：資料在 data/、備份在 backup/；Docker：由環境變數指到掛載的 /data
DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(BASE, "data")
DB_PATH = os.path.join(DATA_DIR, "warroom.db")
BACKUP_DIR = os.environ.get("BACKUP_DIR") or os.path.join(BASE, "backup")
STATIC_DIR = os.path.join(BASE, "static")
DEFAULT_PORT = int(os.environ.get("PORT", "8080"))
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")  # Docker 裡抓不到真正內網 IP，可手動指定
IN_DOCKER = os.path.exists("/.dockerenv")
BACKUP_KEEP_DAYS = 30
BACKUP_HOUR = 3  # 每天 03:00 備份

# 編輯頁共用密碼
DEFAULT_PIN = "0000"
PIN_MAX_FAIL = 5
PIN_LOCK_MINUTES = 10
SESSION_HOURS = 12
STALE_DAYS = 3  # 超過幾天沒人更新，大螢幕卡片變灰

APP_VERSION = "2026-12-30 排工日曆"  # 每次更新改這裡，編輯頁登入畫面和設定頁會顯示
EDITORS = ["權鵬", "許珀源", "安安", "丁楚祐"]
DEFAULT_STAGES = ["保護工程", "拆除", "水電", "泥作", "木工", "油漆", "系統櫃", "燈具安裝", "清潔", "驗收"]
STAGE_STATUS = ["未開始", "進行中", "完成"]
MAT_STATUS = ["待客戶決定", "已決定", "已下單"]
NOTE_KINDS = ["異常", "備註"]
# (期數, 比例%, 觸發條件文字, 綁定工序；__start__ 代表「到開工日」)
DEFAULT_PAYMENTS = [
    (1, 10, "簽約／開工", "__start__"),
    (2, 20, "水電完成", "水電"),
    (3, 30, "木工完成", "木工"),
    (4, 30, "油漆完成", "油漆"),
    (5, 10, "驗收完成", "驗收"),
]
LIGHT_RANK = {"green": 0, "yellow": 1, "red": 2}
LIGHT_ZH = {"": "自動", "green": "綠", "yellow": "黃", "red": "紅"}

WRITE_LOCK = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS sites(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  client TEXT DEFAULT '', phone TEXT DEFAULT '', address TEXT DEFAULT '',
  sales TEXT DEFAULT '', engineer TEXT DEFAULT '',
  start_date TEXT DEFAULT '', end_date TEXT DEFAULT '',
  contract_amount INTEGER DEFAULT 0,
  manual_light TEXT DEFAULT '',
  closed INTEGER DEFAULT 0, closed_at TEXT DEFAULT '',
  caution TEXT DEFAULT '', scope TEXT DEFAULT '',
  created_at TEXT DEFAULT '', updated_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS stages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, name TEXT NOT NULL,
  status TEXT DEFAULT '未開始', crew TEXT DEFAULT '',
  plan_start TEXT DEFAULT '', plan_end TEXT DEFAULT '',
  actual_start TEXT DEFAULT '', actual_end TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS plan_changes(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stage_id INTEGER NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
  ts TEXT NOT NULL, editor TEXT DEFAULT '', detail TEXT DEFAULT '', reason TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS materials(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  item TEXT NOT NULL, due_date TEXT DEFAULT '',
  status TEXT DEFAULT '待客戶決定', note TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, pct INTEGER DEFAULT 0,
  trigger_text TEXT DEFAULT '', trigger_stage TEXT DEFAULT '',
  amount INTEGER DEFAULT 0, claim_ready INTEGER DEFAULT 0,
  received INTEGER DEFAULT 0, received_date TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  ts TEXT NOT NULL, author TEXT DEFAULT '', kind TEXT DEFAULT '備註', content TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS logs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL, editor TEXT DEFAULT '', site_id INTEGER, site_name TEXT DEFAULT '',
  action TEXT DEFAULT '', detail TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY, value TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS crews(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE, trade TEXT DEFAULT '', contact TEXT DEFAULT '',
  phone TEXT DEFAULT '', note TEXT DEFAULT '', created_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_stages_site ON stages(site_id, seq);
CREATE INDEX IF NOT EXISTS idx_logs_site ON logs(site_id, id);
"""

SITE_FIELDS = {"name": "案名", "client": "客戶姓名", "phone": "電話", "address": "地址",
               "sales": "負責業務", "engineer": "負責工務", "start_date": "開工日",
               "end_date": "預計完工日", "contract_amount": "合約總價", "manual_light": "手動狀態燈"}
SITE_TEXTS = {"caution": "注意事項", "scope": "施工內容"}  # 詳情頁的長文字，不用密碼就看得到
STAGE_FIELDS = {"name": "工序名稱", "status": "狀態", "crew": "工班",
                "plan_start": "預排開始", "plan_end": "預排結束",
                "actual_start": "實際開工日", "actual_end": "實際完工日"}
MAT_FIELDS = {"item": "項目", "due_date": "截止日", "status": "狀態", "note": "備註"}
PAY_FIELDS = {"pct": "比例%", "trigger_text": "觸發條件", "trigger_stage": "綁定工序",
              "amount": "金額", "claim_ready": "手動標記可請款", "received": "已收款",
              "received_date": "收款日"}
CREW_FIELDS = {"name": "工班名稱", "trade": "工種", "contact": "聯絡人", "phone": "電話", "note": "備註"}
INT_FIELDS = {"contract_amount", "pct", "amount", "claim_ready", "received"}
DATE_FIELDS = {"start_date", "end_date", "plan_start", "plan_end", "actual_start", "actual_end",
               "due_date", "received_date"}


class ApiError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


# ───────────────────────── 資料庫 ─────────────────────────
def db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def now_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M")


def init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(BACKUP_DIR, exist_ok=True)
    new = not os.path.exists(DB_PATH)
    with db() as conn:
        conn.executescript(SCHEMA)
        have = {r["name"] for r in conn.execute("PRAGMA table_info(sites)")}
        for col in SITE_TEXTS:  # 舊資料庫補上新欄位，原本的資料不動
            if col not in have:
                conn.execute(f"ALTER TABLE sites ADD COLUMN {col} TEXT DEFAULT ''")
        have = {r["name"] for r in conn.execute("PRAGMA table_info(stages)")}
        if "actual_start" not in have:  # 換成排工日曆版：先留一份更新前的資料，再補欄位；原本的日期就當預排
            keep = sqlite3.connect(os.path.join(BACKUP_DIR, "warroom-排工日曆更新前.db"))
            conn.commit()
            conn.backup(keep)
            keep.close()
            conn.execute("ALTER TABLE stages ADD COLUMN actual_start TEXT DEFAULT ''")
            conn.execute("ALTER TABLE stages ADD COLUMN actual_end TEXT DEFAULT ''")
        conn.execute("PRAGMA journal_mode = WAL")
        if not get_setting(conn, "pin_hash"):  # 第一次：密碼預設 0000
            set_pin(conn, DEFAULT_PIN, is_default=True)
        if new:  # 第一次啟動才放範例工地
            seed_samples(conn)
        if not get_setting(conn, "crews_seeded"):  # 第一次有工班名單：把工序裡已經用過的工班帶進來
            for r in conn.execute("SELECT TRIM(crew) c, MIN(name) t FROM stages WHERE TRIM(crew)!='' GROUP BY TRIM(crew)").fetchall():
                conn.execute("INSERT OR IGNORE INTO crews(name, trade, created_at) VALUES(?,?,?)", (r["c"], r["t"], now_str()))
            put_setting(conn, "crews_seeded", "1")


# ───────────────────────── 密碼與登入 ─────────────────────────
def get_setting(conn, key, default=""):
    r = conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r["value"] if r else default


def put_setting(conn, key, value):
    conn.execute("INSERT INTO settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                 (key, value))


def hash_pin(pin, salt):
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), 200_000).hex()


def set_pin(conn, pin, is_default=False):
    salt = secrets.token_hex(16)
    put_setting(conn, "pin_salt", salt)
    put_setting(conn, "pin_hash", hash_pin(pin, salt))
    put_setting(conn, "pin_default", "1" if is_default else "0")


def check_pin(conn, pin):
    salt, h = get_setting(conn, "pin_salt"), get_setting(conn, "pin_hash")
    return bool(salt and h) and hmac.compare_digest(hash_pin(pin, salt), h)


# 登入狀態放記憶體：程式重開大家要重新輸入密碼
SESSIONS = {}  # token -> 到期時間 (time.time())
AUTH = {"fails": 0, "lock_until": 0.0}  # 全公司共用一組密碼，所以錯誤次數也共用
AUTH_LOCK = threading.Lock()


def session_ok(token):
    exp = SESSIONS.get(token or "")
    if exp and exp > time.time():
        return True
    SESSIONS.pop(token or "", None)
    return False


def lock_left():
    return max(0, int(AUTH["lock_until"] - time.time()))


def add_log(conn, editor, site_id, action, detail=""):
    name = ""
    if site_id:
        r = conn.execute("SELECT name FROM sites WHERE id=?", (site_id,)).fetchone()
        name = r["name"] if r else ""
    conn.execute("INSERT INTO logs(ts, editor, site_id, site_name, action, detail) VALUES(?,?,?,?,?,?)",
                 (now_str(), editor, site_id, name, action, detail))


def create_site(conn, f, stages=None):
    ts = now_str()
    cur = conn.execute(
        """INSERT INTO sites(name, client, phone, address, sales, engineer, start_date, end_date,
           contract_amount, manual_light, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
        (f.get("name", ""), f.get("client", ""), f.get("phone", ""), f.get("address", ""),
         f.get("sales", ""), f.get("engineer", ""), f.get("start_date", ""), f.get("end_date", ""),
         int(f.get("contract_amount") or 0), f.get("manual_light", ""), ts, ts))
    sid = cur.lastrowid
    for i, st in enumerate(stages or [{"name": n} for n in DEFAULT_STAGES]):
        conn.execute("INSERT INTO stages(site_id, seq, name, status, crew, plan_start, plan_end) VALUES(?,?,?,?,?,?,?)",
                     (sid, i + 1, st["name"], st.get("status", "未開始"), st.get("crew", ""),
                      st.get("plan_start", ""), st.get("plan_end", "")))
    amt = int(f.get("contract_amount") or 0)
    for seq, pct, txt, stg in DEFAULT_PAYMENTS:
        conn.execute("INSERT INTO payments(site_id, seq, pct, trigger_text, trigger_stage, amount) VALUES(?,?,?,?,?,?)",
                     (sid, seq, pct, txt, stg, round(amt * pct / 100)))
    return sid


def seed_samples(conn):
    """塞 4 個範例工地（3 住宅 + 1 商空），日期以「今天」為基準，讓畫面看起來是活的。
    - 陳宅：超過 3 天沒人更新 → 大螢幕卡片變灰
    - 林宅：選材「油漆色票」已逾期、木工延誤（紅燈）"""
    t = date.today()

    def d(n):
        return (t + timedelta(days=n)).isoformat()

    def stg(name, status, crew="", s=None, e=None):
        return {"name": name, "status": status, "crew": crew,
                "plan_start": d(s) if s is not None else "", "plan_end": d(e) if e is not None else ""}

    def mats(sid, rows):
        for item, due, status in rows:
            conn.execute("INSERT INTO materials(site_id, item, due_date, status) VALUES(?,?,?,?)", (sid, item, due, status))

    # 範例 A（住宅）：泥作進行中，浴室磁磚 2 天內要決定
    a = create_site(conn, {"name": "【範例】信義區 王公館", "client": "王先生", "phone": "0900-000-001",
                           "address": "（範例地址）台北市信義區", "sales": "權鵬", "engineer": "丁楚祐",
                           "start_date": d(-24), "end_date": d(40), "contract_amount": 3200000}, [
        stg("保護工程", "完成", "貝克自家", -24, -23),
        stg("拆除", "完成", "大力拆除", -22, -19),
        stg("水電", "完成", "阿明水電", -18, -10),
        stg("泥作", "進行中", "陳師傅泥作", -9, 3),
        stg("木工", "未開始", "林師傅木作", 4, 18),
        stg("油漆", "未開始", "彩虹油漆", 19, 25),
        stg("系統櫃", "未開始", "優居系統櫃", 26, 29),
        stg("燈具安裝", "未開始", "阿明水電", 30, 31),
        stg("清潔", "未開始", "潔淨清潔", 33, 34),
        stg("驗收", "未開始", "", 38, 40),
    ])
    conn.execute("UPDATE payments SET received=1, received_date=? WHERE site_id=? AND seq=1", (d(-25), a))
    mats(a, [("浴室磁磚花色", d(2), "待客戶決定"), ("木地板色號", d(6), "待客戶決定"),
             ("廚具檯面", d(-5), "已下單")])
    conn.execute("INSERT INTO notes(site_id, ts, author, kind, content) VALUES(?,?,?,?,?)",
                 (a, (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d %H:%M"), "丁楚祐", "異常",
                  "主臥窗邊牆面發現壁癌，已請泥作評估處理，可能多 1 天工期"))

    # 範例 B（住宅）：水電進行中（阿明水電），5 天沒人更新 → 卡片變灰
    b = create_site(conn, {"name": "【範例】大安區 陳宅", "client": "陳小姐", "phone": "0900-000-002",
                           "address": "（範例地址）台北市大安區", "sales": "許珀源", "engineer": "丁楚祐",
                           "start_date": d(-8), "end_date": d(55), "contract_amount": 2150000}, [
        stg("保護工程", "完成", "貝克自家", -8, -8),
        stg("拆除", "完成", "大力拆除", -7, -4),
        stg("水電", "進行中", "阿明水電", -3, 6),
        stg("泥作", "未開始", "陳師傅泥作", 7, 16),
        stg("木工", "未開始", "林師傅木作", 19, 33),
        stg("油漆", "未開始", "彩虹油漆", 34, 40),
        stg("系統櫃", "未開始", "優居系統櫃", 41, 44),
        stg("燈具安裝", "未開始", "阿明水電", 45, 46),
        stg("清潔", "未開始", "潔淨清潔", 48, 49),
        stg("驗收", "未開始", "", 53, 55),
    ])
    conn.execute("UPDATE payments SET received=1, received_date=? WHERE site_id=? AND seq=1", (d(-9), b))
    mats(b, [("廚具型號與顏色", d(5), "待客戶決定"), ("衛浴設備", d(12), "待客戶決定"),
             ("插座開關面板", d(-1), "已決定")])

    # 範例 C（住宅）：木工延誤（紅燈）、油漆色票已逾期；燈具安裝排了阿明水電 → 跟陳宅撞期
    c = create_site(conn, {"name": "【範例】中山區 林宅 老屋翻新", "client": "林先生", "phone": "0900-000-003",
                           "address": "（範例地址）台北市中山區", "sales": "權鵬", "engineer": "許珀源",
                           "start_date": d(-45), "end_date": d(12), "contract_amount": 4500000}, [
        stg("保護工程", "完成", "貝克自家", -45, -45),
        stg("拆除", "完成", "大力拆除", -44, -40),
        stg("水電", "完成", "阿明水電", -39, -30),
        stg("泥作", "完成", "陳師傅泥作", -29, -18),
        stg("木工", "進行中", "林師傅木作", -17, -2),
        stg("油漆", "未開始", "彩虹油漆", 1, 6),
        stg("燈具安裝", "未開始", "阿明水電", 2, 4),
        stg("系統櫃", "未開始", "優居系統櫃", 7, 9),
        stg("清潔", "未開始", "潔淨清潔", 10, 10),
        stg("驗收", "未開始", "", 11, 12),
    ])
    conn.execute("UPDATE payments SET received=1, received_date=? WHERE site_id=? AND seq IN (1,2)", (d(-30), c))
    mats(c, [("全室燈具款式", d(1), "待客戶決定"), ("油漆色票", d(-2), "待客戶決定"),
             ("系統櫃門板", d(-10), "已下單")])
    conn.execute("INSERT INTO notes(site_id, ts, author, kind, content) VALUES(?,?,?,?,?)",
                 (c, (datetime.now() - timedelta(hours=5)).strftime("%Y-%m-%d %H:%M"), "許珀源", "異常",
                  "木工天花板因客戶追加間接照明，進度落後約 3 天"))

    # 範例 D（商空）：咖啡廳店面，拆除進行中，水電 3 天後進場
    e = create_site(conn, {"name": "【範例】內湖 咖啡廳店面", "client": "黃老闆", "phone": "0900-000-004",
                           "address": "（範例地址）台北市內湖區", "sales": "安安", "engineer": "許珀源",
                           "start_date": d(-3), "end_date": d(35), "contract_amount": 1800000}, [
        stg("保護工程", "完成", "貝克自家", -3, -3),
        stg("拆除", "進行中", "大力拆除", -2, 2),
        stg("水電", "未開始", "大成水電", 3, 9),
        stg("空調", "未開始", "冷氣王空調", 6, 8),
        stg("輕隔間", "未開始", "宏達木作", 10, 13),
        stg("木工", "未開始", "宏達木作", 14, 21),
        stg("油漆", "未開始", "美家油漆", 22, 26),
        stg("招牌", "未開始", "亮點招牌", 27, 28),
        stg("燈具安裝", "未開始", "大成水電", 29, 30),
        stg("清潔", "未開始", "潔淨清潔", 32, 32),
        stg("驗收", "未開始", "", 34, 35),
    ])
    conn.execute("UPDATE payments SET received=1, received_date=? WHERE site_id=? AND seq=1", (d(-4), e))
    mats(e, [("吧台檯面石材", d(4), "待客戶決定"), ("招牌字體與燈色", d(15), "待客戶決定")])

    for sid in (a, b, c, e):
        add_log(conn, "系統", sid, "建立範例工地", "")
    conn.execute("UPDATE stages SET actual_start=plan_start WHERE status!='未開始'")
    conn.execute("UPDATE stages SET actual_end=plan_end WHERE status='完成'")
    # 陳宅模擬「5 天沒人更新」
    conn.execute("UPDATE sites SET updated_at=? WHERE id=?",
                 ((datetime.now() - timedelta(days=5)).strftime("%Y-%m-%d %H:%M"), b))


# ───────────────────────── 計算邏輯 ─────────────────────────
def pd(s):
    try:
        return date.fromisoformat(s) if s else None
    except ValueError:
        return None


def stage_dates(s, today):
    """一個工序在日曆上怎麼畫。預排（due_start～due）永遠不動，不會因為前面的工種延誤而順延。
    start～end：最新日期（實際優先；還沒做完就至少到今天）。delay＝超過預排幾天；wait＝該進場卻還沒進場幾天。"""
    ps, pe = pd(s["plan_start"]), pd(s["plan_end"])
    ps, pe = ps or pe, pe or ps
    if ps and pe < ps:
        ps, pe = pe, ps
    a, b = pd(s["actual_start"]), pd(s["actual_end"])
    delay = wait = 0
    if s["status"] == "完成":
        end = b or max(filter(None, (a, pe)), default=None)
        start = min(a or ps or end, end) if end else None
        delay = max(0, (b - pe).days) if b and pe else 0
    elif s["status"] == "進行中":
        start = a or (min(ps, today) if ps else None)
        end = max(pe or today, today) if start else None
        delay = max(0, (today - pe).days) if pe else 0
    else:
        start, end = ps, (max(pe, today) if pe else None)
        wait = max(0, (today - ps).days) if ps else 0
    iso = lambda d: d.isoformat() if d else ""  # noqa: E731
    return {"start": iso(start), "end": iso(end), "due_start": iso(ps), "due": iso(pe), "delay": delay, "wait": wait}


def stage_view(s, site, today, conflict_ids):
    """日曆用的工序資料（大螢幕不用密碼也會拿到，所以只放工種、工班、日期）"""
    return {**{k: s[k] for k in ("id", "name", "status", "crew", "plan_start", "plan_end", "actual_start", "actual_end")},
            "site_id": site["id"], "site": site["name"], "conflict": s["id"] in conflict_ids, **stage_dates(s, today)}


def worse(a, b):
    return a if LIGHT_RANK.get(a, 0) >= LIGHT_RANK.get(b, 0) else b


def load_site_bundle(conn, site_id):
    site = conn.execute("SELECT * FROM sites WHERE id=?", (site_id,)).fetchone()
    if not site:
        raise ApiError("找不到這個工地", 404)
    return (dict(site),
            [dict(r) for r in conn.execute("SELECT * FROM stages WHERE site_id=? ORDER BY seq, id", (site_id,))],
            [dict(r) for r in conn.execute(
                "SELECT * FROM materials WHERE site_id=? ORDER BY CASE WHEN due_date='' THEN 1 ELSE 0 END, due_date, id",
                (site_id,))],
            [dict(r) for r in conn.execute("SELECT * FROM payments WHERE site_id=? ORDER BY seq", (site_id,))])


def payment_claimable(p, site, stages, today):
    if p["received"]:
        return False
    if p["claim_ready"]:
        return True
    tgt = p["trigger_stage"]
    if tgt == "__start__":
        sd = pd(site["start_date"])
        return bool(sd and sd <= today)
    if tgt:
        same = [s for s in stages if s["name"] == tgt]
        return bool(same) and all(s["status"] == "完成" for s in same)
    return False


def analyze_site(site, stages, mats, pays, today, conflict_stage_ids=frozenset()):
    total = len(stages)
    done = sum(1 for s in stages if s["status"] == "完成")
    doing = [s for s in stages if s["status"] == "進行中"]
    progress = round(done / total * 100) if total else 0  # 已完成工種數 ÷ 全部工種數

    last_idx = -1
    for i, s in enumerate(stages):
        if s["status"] != "未開始":
            last_idx = i
    nxt = next((s for s in stages[last_idx + 1:] if s["status"] == "未開始"), None)
    if nxt is None:
        nxt = next((s for s in stages if s["status"] == "未開始"), None)

    delayed, missed_start, upcoming = [], [], []
    for s in stages:
        ps, pe = pd(s["plan_start"]), pd(s["plan_end"])
        if s["status"] != "完成" and pe and pe < today:
            delayed.append({**s, "days": (today - pe).days})
        elif s["status"] == "未開始" and ps and ps < today:
            missed_start.append({**s, "days": (today - ps).days})
        if s["status"] == "未開始" and ps and today <= ps <= today + timedelta(days=3):
            upcoming.append({**s, "days": (ps - today).days})

    pending = [m for m in mats if m["status"] == "待客戶決定"]
    mat_alerts = []
    for m in pending:
        dd = pd(m["due_date"])
        if dd and dd <= today + timedelta(days=7):
            mat_alerts.append({**m, "days": (dd - today).days})
    nearest_mat = None
    dated = [m for m in pending if pd(m["due_date"])]
    if dated:
        m = min(dated, key=lambda x: x["due_date"])
        nearest_mat = {**m, "days": (pd(m["due_date"]) - today).days}
    elif pending:
        nearest_mat = {**pending[0], "days": None}

    claimable = []
    for p in pays:
        p["claimable"] = payment_claimable(p, site, stages, today)
        if p["claimable"]:
            claimable.append(p)

    # 自動燈號
    red, yellow = [], []
    for s in delayed:
        d = stage_dates(s, today)
        red.append(f"{s['name']} 應進場 {d['wait']} 天仍未開始" if d["wait"] else f"{s['name']} 已延誤 {s['days']} 天")
    ed = pd(site["end_date"])
    if ed and ed < today and done < total:
        red.append(f"已超過預計完工日 {(today - ed).days} 天")
    for s in missed_start:
        yellow.append(f"{s['name']} 應進場 {s['days']} 天仍未開始")
    for m in mat_alerts:
        if m["days"] < 0:
            yellow.append(f"選材「{m['item']}」已逾期 {-m['days']} 天")
        elif m["days"] <= 3:
            yellow.append(f"選材「{m['item']}」{m['days']} 天內到期")
    conf = [s for s in stages if s["id"] in conflict_stage_ids]
    for s in conf:
        yellow.append(f"{s['name']}（{s['crew']}）工班撞期")
    auto = "red" if red else ("yellow" if yellow else "green")
    manual = site.get("manual_light") or ""
    light = worse(auto, manual) if manual else auto

    return {
        "progress": progress, "done": done, "total": total,
        "current": [{"name": s["name"], "crew": s["crew"], "plan_end": s["plan_end"]} for s in doing],
        "next": ({"name": nxt["name"], "crew": nxt["crew"], "plan_start": nxt["plan_start"],
                  "days": (pd(nxt["plan_start"]) - today).days if pd(nxt["plan_start"]) else None} if nxt else None),
        "nearest_mat": nearest_mat,
        "delayed": delayed, "missed_start": missed_start, "upcoming": upcoming,
        "mat_alerts": mat_alerts, "claimable": claimable,
        "auto_light": auto, "manual_light": manual, "light": light,
        "reasons": red + yellow,
    }


def crew_bars(conn, today):
    """所有進行中工地、尚未完成、有工班和日期的工序，日期用最新的（做超過預排就算到今天）。"""
    rows = conn.execute(
        """SELECT st.*, s.name AS site_name FROM stages st JOIN sites s ON s.id = st.site_id
           WHERE s.closed = 0 AND st.status != '完成' AND TRIM(st.crew) != ''""").fetchall()
    bars = []
    for r in rows:
        d = stage_dates(r, today)
        if d["start"]:
            bars.append({"id": r["id"], "site_id": r["site_id"], "site": r["site_name"], "stage": r["name"],
                         "crew": r["crew"].strip(), "conflict": False, "_s": pd(d["start"]), "_e": pd(d["end"])})
    # 撞期偵測：同一工班、不同工地、日期重疊，且還沒過去
    conflicts = []
    by_crew = {}
    for b in bars:
        by_crew.setdefault(b["crew"], []).append(b)
    for crew, lst in by_crew.items():
        for i in range(len(lst)):
            for j in range(i + 1, len(lst)):
                x, y = lst[i], lst[j]
                if x["site_id"] == y["site_id"]:
                    continue
                s, e = max(x["_s"], y["_s"]), min(x["_e"], y["_e"])
                if s <= e and e >= today:
                    x["conflict"] = y["conflict"] = True
                    conflicts.append({"crew": crew, "from": max(s, today).isoformat(), "to": e.isoformat(),
                                      "a": f"{x['site']}・{x['stage']}", "b": f"{y['site']}・{y['stage']}",
                                      "site_ids": [x["site_id"], y["site_id"]]})
    return bars, conflicts


def dashboard_data(conn):
    today = date.today()
    bars, conflicts = crew_bars(conn, today)
    conflict_ids = frozenset(b["id"] for b in bars if b["conflict"])
    sites = conn.execute("SELECT id FROM sites WHERE closed=0 ORDER BY start_date, id").fetchall()
    now = datetime.now()
    week_end = today + timedelta(days=7)
    cards, events, goals = [], [], []
    # 大螢幕不放金額、客戶電話地址：這裡只挑要顯示的欄位，不要整筆 site 丟出去
    alerts = {"upcoming": [], "materials": [], "delayed": [], "conflicts": conflicts}
    for r in sites:
        site, stages, mats, pays = load_site_bundle(conn, r["id"])
        a = analyze_site(site, stages, mats, pays, today, conflict_ids)
        stale_days = 0
        try:
            age = now - datetime.strptime(site["updated_at"], "%Y-%m-%d %H:%M")
            if age > timedelta(days=STALE_DAYS):
                stale_days = age.days
        except ValueError:
            pass
        cards.append({"id": site["id"], "name": site["name"], "engineer": site["engineer"],
                      "end_date": site["end_date"],
                      "progress": a["progress"], "done": a["done"], "total": a["total"],
                      "current": a["current"], "next": a["next"],
                      "light": a["light"], "manual_light": a["manual_light"],
                      "reasons": a["reasons"], "stale_days": stale_days,
                      "materials": [{"item": x["item"], "date": x["due_date"], "status": x["status"],
                                     "days": (pd(x["due_date"]) - today).days if pd(x["due_date"]) else None}
                                    for x in mats]})
        events += [stage_view(s, site, today, conflict_ids) for s in stages]
        goals.append({"site_id": site["id"], "site": site["name"], "date": site["end_date"]})
        for s in stages:  # 未來 7 天（含今天）要進場的工種
            ps = pd(s["plan_start"])
            if s["status"] == "未開始" and ps and today <= ps <= week_end:
                alerts["upcoming"].append({"site": site["name"], "stage": s["name"], "crew": s["crew"],
                                           "date": s["plan_start"], "days": (ps - today).days})
        for s in a["missed_start"]:
            alerts["upcoming"].append({"site": site["name"], "stage": s["name"], "crew": s["crew"],
                                       "date": s["plan_start"], "days": -s["days"], "missed": True})
        for m in a["mat_alerts"]:
            alerts["materials"].append({"site": site["name"], "item": m["item"], "date": m["due_date"], "days": m["days"]})
        for s in a["delayed"]:
            alerts["delayed"].append({"site": site["name"], "stage": s["name"], "crew": s["crew"],
                                      "date": s["plan_end"], "days": s["days"]})
    alerts["upcoming"].sort(key=lambda x: (not x.get("missed"), x["date"]))
    alerts["materials"].sort(key=lambda x: x["days"])
    alerts["delayed"].sort(key=lambda x: -x["days"])
    rank = {"red": 0, "yellow": 1, "green": 2}
    cards.sort(key=lambda c: (rank[c["light"]], c["end_date"] or "9999"))
    summary = {"active": len(cards),
               "upcoming_7d": sum(1 for x in alerts["upcoming"] if not x.get("missed")),
               "mat_overdue": sum(1 for x in alerts["materials"] if x["days"] < 0),
               "delayed": len(alerts["delayed"]), "conflicts": len(conflicts)}

    return {"today": today.isoformat(), "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "summary": summary, "cards": cards, "alerts": alerts,
            "calendar": {"events": events, "goals": goals},
            "urls": server_urls()}


# ───────────────────────── 寫入工具 ─────────────────────────
def clean_value(field, v):
    if field in INT_FIELDS:
        if v in (None, "", False):
            return 0
        if v is True:
            return 1
        try:
            return int(float(str(v).replace(",", "")))
        except ValueError:
            raise ApiError(f"「{v}」不是數字")
    v = "" if v is None else str(v).strip()
    if field in DATE_FIELDS and v and not pd(v):
        raise ApiError(f"日期格式不對：{v}")
    if field == "status" and v and v not in STAGE_STATUS + MAT_STATUS:
        raise ApiError(f"狀態不對：{v}")
    if field == "manual_light" and v not in LIGHT_ZH:
        raise ApiError("狀態燈只能是 自動/綠/黃/紅")
    return v


def show(field, v):
    if field == "manual_light":
        return LIGHT_ZH.get(v, v)
    if field in ("claim_ready", "received"):
        return "是" if v else "否"
    if field == "trigger_stage":
        return "開工日" if v == "__start__" else (v or "手動")
    if field in ("amount", "contract_amount"):
        return f"{int(v or 0):,}"
    if field in SITE_TEXTS and v and len(v) > 300:
        return v[:300] + "…"
    return v if v not in ("", None) else "（空白）"


def update_row(conn, table, row_id, labels, body):
    row = conn.execute(f"SELECT * FROM {table} WHERE id=?", (row_id,)).fetchone()
    if not row:
        raise ApiError("找不到資料，可能已被別人刪除，請重新整理", 404)
    changes, diffs = {}, []
    for f, label in labels.items():
        if f in body:
            nv = clean_value(f, body[f])
            if nv != row[f]:
                changes[f] = nv
                diffs.append(f"{label}：{show(f, row[f])} → {show(f, nv)}")
    if changes:
        sets = ", ".join(f"{k}=?" for k in changes)
        conn.execute(f"UPDATE {table} SET {sets} WHERE id=?", (*changes.values(), row_id))
    return dict(row), diffs


def touch(conn, site_id):
    conn.execute("UPDATE sites SET updated_at=? WHERE id=?", (now_str(), site_id))


def need_editor(body):
    ed = (body or {}).get("editor", "")
    if ed not in EDITORS:
        raise ApiError("請先在上方選擇「修改人」")
    return ed


# ───────────────────────── API ─────────────────────────
def api_info(conn, m, body, q):
    return {"editors": EDITORS, "stage_status": STAGE_STATUS, "mat_status": MAT_STATUS,
            "note_kinds": NOTE_KINDS, "default_stages": DEFAULT_STAGES, "urls": server_urls(),
            "version": APP_VERSION}


def api_dashboard(conn, m, body, q):
    return dashboard_data(conn)


def api_dashboard_site(conn, m, body, q):
    """大螢幕點工地卡片看的詳情。不用密碼，所以只挑能公開的欄位：
    沒有金額、收款、客戶姓名電話地址，也沒有內部備註。"""
    today = date.today()
    site, stages, mats, pays = load_site_bundle(conn, int(m.group(1)))
    if site["closed"]:
        raise ApiError("這個工地已結案", 404)
    bars, _ = crew_bars(conn, today)
    cids = frozenset(b["id"] for b in bars if b["conflict"])
    a = analyze_site(site, stages, mats, pays, today, cids)
    return {"today": today.isoformat(),
            "site": {k: site[k] for k in ("id", "name", "sales", "engineer", "start_date", "end_date",
                                          "caution", "scope", "updated_at")},
            "analysis": {k: a[k] for k in ("progress", "done", "total", "light", "reasons")},
            "stages": [stage_view(s, site, today, cids) for s in stages],
            "materials": [{k: x[k] for k in ("item", "due_date", "status")} for x in mats]}


def api_auth(conn, m, body, q):
    ok = session_ok(body.get("_token"))
    return {"ok": ok, "pin_default": ok and get_setting(conn, "pin_default") == "1", "locked": lock_left()}


def api_login(conn, m, body, q):
    with AUTH_LOCK:
        left = lock_left()
        if left:
            raise ApiError(f"密碼錯太多次，已鎖定，請 {left // 60 + 1} 分鐘後再試", 423)
        if check_pin(conn, str(body.get("pin", ""))):
            AUTH["fails"] = 0
            token = secrets.token_urlsafe(24)
            now = time.time()
            for k in [k for k, v in SESSIONS.items() if v < now]:  # 順手清掉過期的
                SESSIONS.pop(k, None)
            SESSIONS[token] = now + SESSION_HOURS * 3600
            return {"ok": True, "pin_default": get_setting(conn, "pin_default") == "1", "_cookie": token}
        AUTH["fails"] += 1
        if AUTH["fails"] >= PIN_MAX_FAIL:
            AUTH["fails"] = 0
            AUTH["lock_until"] = time.time() + PIN_LOCK_MINUTES * 60
            print(f"[密碼] 連續輸入錯誤 {PIN_MAX_FAIL} 次，編輯頁鎖定 {PIN_LOCK_MINUTES} 分鐘")
            raise ApiError(f"密碼錯誤 {PIN_MAX_FAIL} 次，鎖定 {PIN_LOCK_MINUTES} 分鐘", 423)
        raise ApiError(f"密碼錯誤，還可以再試 {PIN_MAX_FAIL - AUTH['fails']} 次", 401)


def api_logout(conn, m, body, q):
    SESSIONS.pop(body.get("_token") or "", None)
    return {"ok": True, "_cookie": ""}


def api_change_pin(conn, m, body, q):
    ed = need_editor(body)
    if not check_pin(conn, str(body.get("old_pin", ""))):
        raise ApiError("目前的密碼不對")
    new = str(body.get("new_pin", ""))
    if not re.fullmatch(r"\d{4}", new):
        raise ApiError("新密碼要是 4 位數字")
    if new == DEFAULT_PIN:
        raise ApiError("不能用預設的 0000，請換一組")
    set_pin(conn, new)
    keep = body.get("_token")
    for k in [k for k in SESSIONS if k != keep]:  # 其他裝置要用新密碼重新登入
        SESSIONS.pop(k, None)
    add_log(conn, ed, None, "修改編輯頁密碼", "")
    return {"ok": True}


def api_sites(conn, m, body, q):
    today = date.today()
    bars, _ = crew_bars(conn, today)
    cids = frozenset(b["id"] for b in bars if b["conflict"])
    out = []
    for r in conn.execute("SELECT id FROM sites ORDER BY closed, start_date DESC, id DESC"):
        site, stages, mats, pays = load_site_bundle(conn, r["id"])
        a = analyze_site(site, stages, mats, pays, today, cids)
        out.append({"id": site["id"], "name": site["name"], "client": site["client"], "closed": site["closed"],
                    "light": a["light"] if not site["closed"] else "", "progress": a["progress"]})
    crews = [r[0] for r in conn.execute("SELECT name FROM crews ORDER BY trade, name")]
    for r in conn.execute("SELECT TRIM(crew) FROM stages WHERE TRIM(crew)!='' GROUP BY TRIM(crew) ORDER BY COUNT(*) DESC"):
        if r[0] not in crews:
            crews.append(r[0])
    return {"sites": out, "crews": crews}


# ───────── 工班名單 ─────────
def api_crews(conn, m, body, q):
    rows = []
    for r in conn.execute("SELECT * FROM crews ORDER BY trade, name"):
        d = dict(r)
        d["active"] = conn.execute(
            """SELECT COUNT(*) FROM stages st JOIN sites s ON s.id=st.site_id
               WHERE s.closed=0 AND st.status!='完成' AND TRIM(st.crew)=?""", (r["name"],)).fetchone()[0]
        rows.append(d)
    listed = {r["name"] for r in rows}
    unlisted = [r[0] for r in conn.execute("SELECT TRIM(crew) FROM stages WHERE TRIM(crew)!='' GROUP BY TRIM(crew)")
                if r[0] not in listed]
    return {"crews": rows, "unlisted": unlisted}


def api_crew_add(conn, m, body, q):
    ed = need_editor(body)
    f = {k: str(body.get(k, "") or "").strip() for k in CREW_FIELDS}
    if not f["name"]:
        raise ApiError("請輸入工班名稱")
    if conn.execute("SELECT 1 FROM crews WHERE name=?", (f["name"],)).fetchone():
        raise ApiError(f"「{f['name']}」已經在名單裡了")
    conn.execute("INSERT INTO crews(name, trade, contact, phone, note, created_at) VALUES(?,?,?,?,?,?)",
                 (f["name"], f["trade"], f["contact"], f["phone"], f["note"], now_str()))
    add_log(conn, ed, None, "新增工班", f"{f['name']}（{f['trade'] or '未填工種'}）")
    return {"ok": True}


def api_crew_update(conn, m, body, q):
    ed = need_editor(body)
    r = row_site(conn, "crews", int(m.group(1)))
    if "name" in body:
        new = str(body["name"] or "").strip()
        if not new:
            raise ApiError("工班名稱不能空白")
        if new != r["name"] and conn.execute("SELECT 1 FROM crews WHERE name=?", (new,)).fetchone():
            raise ApiError(f"「{new}」已經在名單裡了")
    _, diffs = update_row(conn, "crews", r["id"], CREW_FIELDS, body)
    if "name" in body and str(body["name"]).strip() != r["name"]:
        # 改名：所有工序裡的這個工班一起改，排程和撞期才不會斷掉
        n = conn.execute("UPDATE stages SET crew=? WHERE TRIM(crew)=?", (str(body["name"]).strip(), r["name"])).rowcount
        diffs.append(f"同步更新 {n} 個工序")
    if diffs:
        add_log(conn, ed, None, f"修改工班「{r['name']}」", "；".join(diffs))
    return {"ok": True}


def api_crew_delete(conn, m, body, q):
    ed = need_editor(body)
    r = row_site(conn, "crews", int(m.group(1)))
    conn.execute("DELETE FROM crews WHERE id=?", (r["id"],))
    add_log(conn, ed, None, "從名單移除工班", f"{r['name']}（已排的工序不受影響）")
    return {"ok": True}


def api_site_get(conn, m, body, q):
    sid = int(m.group(1))
    today = date.today()
    site, stages, mats, pays = load_site_bundle(conn, sid)
    bars, _ = crew_bars(conn, today)
    cids = frozenset(b["id"] for b in bars if b["conflict"])
    a = analyze_site(site, stages, mats, pays, today, cids)
    for s in stages:
        s.update(stage_view(s, site, today, cids), changes=[])
    by_id = {s["id"]: s for s in stages}
    for c in conn.execute("""SELECT c.* FROM plan_changes c JOIN stages st ON st.id=c.stage_id
                             WHERE st.site_id=? ORDER BY c.id DESC""", (sid,)):
        by_id[c["stage_id"]]["changes"].append({k: c[k] for k in ("ts", "editor", "detail", "reason")})
    notes = [dict(r) for r in conn.execute("SELECT * FROM notes WHERE site_id=? ORDER BY id DESC", (sid,))]
    logs = [dict(r) for r in conn.execute("SELECT * FROM logs WHERE site_id=? ORDER BY id DESC LIMIT 80", (sid,))]
    return {"today": today.isoformat(), "site": site, "stages": stages, "materials": mats, "payments": pays, "notes": notes, "logs": logs,
            "analysis": {k: a[k] for k in ("progress", "light", "auto_light", "manual_light", "reasons", "done", "total")}}


def api_site_create(conn, m, body, q):
    ed = need_editor(body)
    f = {k: clean_value(k, body.get(k, "")) for k in SITE_FIELDS}
    if not f["name"]:
        raise ApiError("案名一定要填")
    sid = create_site(conn, f)
    add_log(conn, ed, sid, "新增工地", f"客戶：{f['client']}；開工 {f['start_date'] or '未定'}")
    return {"id": sid}


def api_site_update(conn, m, body, q):
    ed = need_editor(body)
    sid = int(m.group(1))
    if "name" in body and not str(body["name"]).strip():
        raise ApiError("案名不能空白")
    _, diffs = update_row(conn, "sites", sid, {**SITE_FIELDS, **SITE_TEXTS}, body)
    if diffs:
        touch(conn, sid)
        add_log(conn, ed, sid, "修改工地說明" if set(body) & set(SITE_TEXTS) else "修改基本資料", "；".join(diffs))
    return {"ok": True, "changed": len(diffs)}


def api_site_close(conn, m, body, q):
    ed = need_editor(body)
    sid = int(m.group(1))
    closed = 1 if body.get("closed", 1) else 0
    conn.execute("UPDATE sites SET closed=?, closed_at=? WHERE id=?",
                 (closed, now_str() if closed else "", sid))
    touch(conn, sid)
    add_log(conn, ed, sid, "結案" if closed else "重新開啟", "")
    return {"ok": True}


def api_site_delete(conn, m, body, q):
    ed = need_editor(body)
    sid = int(m.group(1))
    site = conn.execute("SELECT name FROM sites WHERE id=?", (sid,)).fetchone()
    if not site:
        raise ApiError("找不到這個工地", 404)
    if body.get("confirm_name") != site["name"]:
        raise ApiError("輸入的案名不一致，沒有刪除")
    add_log(conn, ed, sid, "刪除工地", f"已刪除「{site['name']}」")
    conn.execute("DELETE FROM sites WHERE id=?", (sid,))
    return {"ok": True}


def api_stage_add(conn, m, body, q):
    ed = need_editor(body)
    sid = int(m.group(1))
    name = str(body.get("name", "")).strip()
    if not name:
        raise ApiError("請輸入工序名稱")
    seq = conn.execute("SELECT COALESCE(MAX(seq),0)+1 FROM stages WHERE site_id=?", (sid,)).fetchone()[0]
    conn.execute("INSERT INTO stages(site_id, seq, name) VALUES(?,?,?)", (sid, seq, name))
    touch(conn, sid)
    add_log(conn, ed, sid, "新增工序", name)
    return {"ok": True}


def stage_site(conn, stage_id):
    r = conn.execute("SELECT * FROM stages WHERE id=?", (stage_id,)).fetchone()
    if not r:
        raise ApiError("找不到這個工序，請重新整理", 404)
    return dict(r)


def change_stage(conn, ed, st, body, action=None):
    """改一個工序。改狀態會自動記實際日期；已經排好的預排日期鎖住，要改一定要寫原因。"""
    today = date.today().isoformat()
    new = {k: clean_value(k, body[k]) if k in body else st[k] for k in STAGE_FIELDS}
    if not new["name"]:
        raise ApiError("工序名稱不能空白")
    if new["status"] not in STAGE_STATUS:
        raise ApiError("狀態不對")
    # 實際日期跟著狀態走
    if new["status"] == "未開始":
        new["actual_start"] = new["actual_end"] = ""
    elif new["status"] == "進行中":
        new["actual_end"] = ""
        if st["status"] == "未開始" and not new["actual_start"]:
            new["actual_start"] = today
    elif st["status"] != "完成" and not new["actual_end"]:
        new["actual_end"] = today
    if max(new["actual_start"], new["actual_end"]) > today:
        raise ApiError("實際日期不能是未來的日子")
    if new["actual_start"] and new["actual_end"] and new["actual_end"] < new["actual_start"]:
        raise ApiError("完工日不能比開工日早")
    # 預排
    plan = ("plan_start", "plan_end")
    reason = str(body.get("reason") or "").strip()
    changed = any(new[k] != st[k] for k in plan)
    locked = any(st[k] and new[k] != st[k] for k in plan)
    if changed:
        if bool(new["plan_start"]) != bool(new["plan_end"]):
            raise ApiError("預排的開始和結束都要填")
        if new["plan_end"] < new["plan_start"]:
            raise ApiError("結束日不能比開始日早")
        if locked and not reason:
            raise ApiError("預排已經鎖住，要改請先寫原因")
    _, diffs = update_row(conn, "stages", st["id"], STAGE_FIELDS, new)
    if locked:
        old = "～".join(st[k] or "未定" for k in plan)
        detail = f"{old} → {'～'.join(new[k] for k in plan) if new['plan_start'] else '取消預排'}"
        conn.execute("INSERT INTO plan_changes(stage_id, ts, editor, detail, reason) VALUES(?,?,?,?,?)",
                     (st["id"], now_str(), ed, detail, reason))
        diffs.append(f"改預排原因：{reason}")
    if diffs:
        touch(conn, st["site_id"])
        add_log(conn, ed, st["site_id"], action or f"修改工序「{st['name']}」",
                (f"{st['name']}：" if action else "") + "；".join(diffs))
    return {"ok": True}


def api_stage_update(conn, m, body, q):
    return change_stage(conn, need_editor(body), stage_site(conn, int(m.group(1))), body)


def api_stage_done(conn, m, body, q):
    """一鍵完成：記下今天完工。下一個工序不會自動開工，要真的進場才按，才看得出誰沒進場。"""
    return change_stage(conn, need_editor(body), stage_site(conn, int(m.group(1))), {"status": "完成"}, "工序完成")


def api_schedule(conn, m, body, q):
    """從日曆排工：工地裡有同名、還沒排日期的工序就直接填進去，沒有才新增一個。"""
    ed = need_editor(body)
    sid = int(m.group(1))
    if not conn.execute("SELECT 1 FROM sites WHERE id=?", (sid,)).fetchone():
        raise ApiError("找不到這個工地", 404)
    name, crew = str(body.get("name") or "").strip(), str(body.get("crew") or "").strip()
    ps, pe = clean_value("plan_start", body.get("plan_start")), clean_value("plan_end", body.get("plan_end"))
    if not name:
        raise ApiError("請選工種")
    if not ps or not pe:
        raise ApiError("預排的開始和結束都要填")
    if pe < ps:
        raise ApiError("結束日不能比開始日早")
    lst = [dict(r) for r in conn.execute("SELECT * FROM stages WHERE site_id=? ORDER BY seq, id", (sid,))]
    # 已完成又沒日期的，只有補過去的日期才填進去；排未來的日期代表再進場一次
    st = next((x for x in lst if x["name"] == name and not x["plan_start"] and not x["plan_end"]
               and (x["status"] != "完成" or pe <= date.today().isoformat())), None)
    if st:
        change_stage(conn, ed, st, {"plan_start": ps, "plan_end": pe, **({"crew": crew} if crew else {})}, "排工")
        return {"ok": True, "id": st["id"]}
    before = [i for i, x in enumerate(lst) if x["plan_start"] and x["plan_start"] <= ps]
    after = [i for i, x in enumerate(lst) if x["plan_start"] and x["plan_start"] > ps]
    at = before[-1] + 1 if before else after[0] if after else len(lst)
    new_id = conn.execute("INSERT INTO stages(site_id, seq, name, crew, plan_start, plan_end) VALUES(?,?,?,?,?,?)",
                          (sid, 0, name, crew, ps, pe)).lastrowid
    ids = [x["id"] for x in lst]
    ids.insert(at, new_id)
    for i, x in enumerate(ids):
        conn.execute("UPDATE stages SET seq=? WHERE id=?", (i + 1, x))
    touch(conn, sid)
    add_log(conn, ed, sid, "排工", f"新增 {name}（{crew or '工班未定'}）{ps}～{pe}")
    return {"ok": True, "id": new_id}


def api_stage_move(conn, m, body, q):
    ed = need_editor(body)
    st = stage_site(conn, int(m.group(1)))
    lst = [dict(r) for r in conn.execute("SELECT id, name FROM stages WHERE site_id=? ORDER BY seq, id", (st["site_id"],))]
    idx = next(i for i, r in enumerate(lst) if r["id"] == st["id"])
    j = idx + (1 if int(body.get("dir", 1)) > 0 else -1)
    if 0 <= j < len(lst):
        lst[idx], lst[j] = lst[j], lst[idx]
        for i, r in enumerate(lst):
            conn.execute("UPDATE stages SET seq=? WHERE id=?", (i + 1, r["id"]))
        touch(conn, st["site_id"])
        add_log(conn, ed, st["site_id"], "調整工序順序", " → ".join(r["name"] for r in lst))
    return {"ok": True}


def api_stage_order(conn, m, body, q):
    """拖拉排序：一次收下整串工序的新順序，只改 seq，其他欄位不動"""
    ed = need_editor(body)
    sid = int(m.group(1))
    lst = [dict(r) for r in conn.execute("SELECT id, name FROM stages WHERE site_id=? ORDER BY seq, id", (sid,))]
    names = {r["id"]: r["name"] for r in lst}
    ids = body.get("ids")
    if not lst:
        raise ApiError("找不到這個工地的工序", 404)
    if not isinstance(ids, list) or any(type(i) is not int for i in ids) or sorted(ids) != sorted(names):
        raise ApiError("工序剛被別人新增或刪除，畫面已更新，請再拖一次", 409)
    if ids != [r["id"] for r in lst]:
        for i, stage_id in enumerate(ids):
            conn.execute("UPDATE stages SET seq=? WHERE id=?", (i + 1, stage_id))
        touch(conn, sid)
        add_log(conn, ed, sid, "調整工序順序", " → ".join(names[i] for i in ids))
    return {"ok": True}


def api_stage_delete(conn, m, body, q):
    ed = need_editor(body)
    st = stage_site(conn, int(m.group(1)))
    conn.execute("DELETE FROM stages WHERE id=?", (st["id"],))
    touch(conn, st["site_id"])
    add_log(conn, ed, st["site_id"], "刪除工序", st["name"])
    return {"ok": True}


def api_mat_add(conn, m, body, q):
    ed = need_editor(body)
    sid = int(m.group(1))
    item = str(body.get("item", "")).strip()
    if not item:
        raise ApiError("請輸入選材項目")
    due = clean_value("due_date", body.get("due_date", ""))
    conn.execute("INSERT INTO materials(site_id, item, due_date, status) VALUES(?,?,?,'待客戶決定')", (sid, item, due))
    touch(conn, sid)
    add_log(conn, ed, sid, "新增選材待辦", f"{item}（截止 {due or '未定'}）")
    return {"ok": True}


def row_site(conn, table, rid):
    r = conn.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ApiError("找不到資料，請重新整理", 404)
    return dict(r)


def api_mat_update(conn, m, body, q):
    ed = need_editor(body)
    r = row_site(conn, "materials", int(m.group(1)))
    _, diffs = update_row(conn, "materials", r["id"], MAT_FIELDS, body)
    if diffs:
        touch(conn, r["site_id"])
        add_log(conn, ed, r["site_id"], f"修改選材「{r['item']}」", "；".join(diffs))
    return {"ok": True}


def api_mat_delete(conn, m, body, q):
    ed = need_editor(body)
    r = row_site(conn, "materials", int(m.group(1)))
    conn.execute("DELETE FROM materials WHERE id=?", (r["id"],))
    touch(conn, r["site_id"])
    add_log(conn, ed, r["site_id"], "刪除選材待辦", r["item"])
    return {"ok": True}


def api_pay_update(conn, m, body, q):
    ed = need_editor(body)
    r = row_site(conn, "payments", int(m.group(1)))
    if body.get("received") and not r["received"] and not body.get("received_date"):
        body["received_date"] = date.today().isoformat()
    _, diffs = update_row(conn, "payments", r["id"], PAY_FIELDS, body)
    if diffs:
        touch(conn, r["site_id"])
        add_log(conn, ed, r["site_id"], f"修改第 {r['seq']} 期款", "；".join(diffs))
    return {"ok": True}


def api_pay_recalc(conn, m, body, q):
    ed = need_editor(body)
    sid = int(m.group(1))
    s = conn.execute("SELECT contract_amount FROM sites WHERE id=?", (sid,)).fetchone()
    if not s:
        raise ApiError("找不到這個工地", 404)
    total = s["contract_amount"] or 0
    for p in conn.execute("SELECT id, pct FROM payments WHERE site_id=?", (sid,)).fetchall():
        conn.execute("UPDATE payments SET amount=? WHERE id=?", (round(total * p["pct"] / 100), p["id"]))
    touch(conn, sid)
    add_log(conn, ed, sid, "依合約總價重算各期金額", f"合約總價 {total:,}")
    return {"ok": True}


def api_note_add(conn, m, body, q):
    ed = need_editor(body)
    sid = int(m.group(1))
    content = str(body.get("content", "")).strip()
    if not content:
        raise ApiError("請輸入內容")
    kind = body.get("kind") if body.get("kind") in NOTE_KINDS else "備註"
    conn.execute("INSERT INTO notes(site_id, ts, author, kind, content) VALUES(?,?,?,?,?)",
                 (sid, now_str(), ed, kind, content))
    touch(conn, sid)
    add_log(conn, ed, sid, f"新增{kind}", content[:60])
    return {"ok": True}


def api_note_delete(conn, m, body, q):
    ed = need_editor(body)
    r = row_site(conn, "notes", int(m.group(1)))
    conn.execute("DELETE FROM notes WHERE id=?", (r["id"],))
    touch(conn, r["site_id"])
    add_log(conn, ed, r["site_id"], f"刪除{r['kind']}", r["content"][:60])
    return {"ok": True}


def api_logs(conn, m, body, q):
    return {"logs": [dict(r) for r in conn.execute("SELECT * FROM logs ORDER BY id DESC LIMIT 200")]}


# ───────────────────────── 匯出 CSV ─────────────────────────
EXPORTS = {
    "sites": ("工地總表", None),
    "stages": ("工序", """SELECT s.name 案名, st.seq 順序, st.name 工序, st.status 狀態, st.crew 工班,
                       st.plan_start 預排開始, st.plan_end 預排結束,
                       st.actual_start 實際開工日, st.actual_end 實際完工日
                       FROM stages st JOIN sites s ON s.id=st.site_id ORDER BY s.id, st.seq"""),
    "materials": ("客戶選材", """SELECT s.name 案名, m.item 項目, m.due_date 截止日, m.status 狀態, m.note 備註
                       FROM materials m JOIN sites s ON s.id=m.site_id ORDER BY s.id, m.due_date"""),
    "payments": ("收款", """SELECT s.name 案名, p.seq 期數, p.pct 比例, p.trigger_text 觸發條件,
                       CASE p.trigger_stage WHEN '__start__' THEN '開工日' ELSE p.trigger_stage END 綁定工序,
                       p.amount 金額, CASE p.received WHEN 1 THEN '已收' ELSE '未收' END 收款狀態, p.received_date 收款日
                       FROM payments p JOIN sites s ON s.id=p.site_id ORDER BY s.id, p.seq"""),
    "notes": ("異常備註", """SELECT s.name 案名, n.ts 時間, n.kind 類別, n.author 記錄人, n.content 內容
                       FROM notes n JOIN sites s ON s.id=n.site_id ORDER BY n.id DESC"""),
    "logs": ("修改紀錄", """SELECT ts 時間, editor 修改人, site_name 案名, action 動作, detail 內容
                       FROM logs ORDER BY id DESC"""),
}


def export_csv(conn, key):
    title, sql = EXPORTS[key]
    buf = io.StringIO()
    w = csv.writer(buf)
    if key == "sites":
        today = date.today()
        w.writerow(["案名", "客戶姓名", "電話", "地址", "負責業務", "負責工務", "開工日", "預計完工日",
                    "合約總價", "整體進度%", "狀態燈", "目前工種", "是否結案", "最後更新", "注意事項", "施工內容"])
        for r in conn.execute("SELECT id FROM sites ORDER BY closed, id"):
            s, st, ma, pa = load_site_bundle(conn, r["id"])
            a = analyze_site(s, st, ma, pa, today)
            w.writerow([s["name"], s["client"], s["phone"], s["address"], s["sales"], s["engineer"],
                        s["start_date"], s["end_date"], s["contract_amount"], a["progress"],
                        LIGHT_ZH[a["light"]], "、".join(c["name"] for c in a["current"]),
                        "已結案" if s["closed"] else "進行中", s["updated_at"], s["caution"], s["scope"]])
    else:
        cur = conn.execute(sql)
        w.writerow([d[0] for d in cur.description])
        for row in cur:
            w.writerow(list(row))
    # 加 BOM，Excel 打開中文才不會亂碼
    return title, ("﻿" + buf.getvalue()).encode("utf-8")


# ───────────────────────── 備份 ─────────────────────────
def backup_once():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    path = os.path.join(BACKUP_DIR, f"warroom-{date.today().isoformat()}.db")
    if not os.path.exists(path):
        src, dst = sqlite3.connect(DB_PATH), sqlite3.connect(path)
        with dst:
            src.backup(dst)
        src.close()
        dst.close()
        print(f"[備份] 已備份資料庫 → {path}")
    cutoff = date.today() - timedelta(days=BACKUP_KEEP_DAYS - 1)  # 保留最近 30 天（含今天）
    for fn in os.listdir(BACKUP_DIR):
        mm = re.match(r"warroom-(\d{4}-\d{2}-\d{2})\.db$", fn)
        if mm and pd(mm.group(1)) and pd(mm.group(1)) < cutoff:
            os.remove(os.path.join(BACKUP_DIR, fn))
            print(f"[備份] 刪除超過 {BACKUP_KEEP_DAYS} 天的舊備份 {fn}")


def backup_loop():
    """每分鐘看一次：過了 03:00 而今天還沒備份就備份。
    所以平常是 03:00 備份；如果 03:00 時主機沒開，開機後會馬上補一份。"""
    while True:
        try:
            if datetime.now().hour >= BACKUP_HOUR:
                backup_once()
        except Exception as e:  # 備份失敗不能讓網站掛掉
            print(f"[備份] 失敗：{e}")
        time.sleep(60)


# ───────────────────────── 網址 ─────────────────────────
PORT_IN_USE = DEFAULT_PORT


_IP_CACHE = {"t": 0, "ips": []}


def lan_ips():
    """找出這台電腦所有內網 IP（同時接網路線和 Wi-Fi 時會有兩個）。結果快取 60 秒。"""
    if time.time() - _IP_CACHE["t"] < 60:
        return _IP_CACHE["ips"]
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # 不會真的送出封包，只是讓系統挑出內網 IP
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:  # Mac / Linux：列出每張網卡的 IP
        import subprocess
        out = subprocess.run(["ifconfig"], capture_output=True, text=True, timeout=3).stdout
        for ip in re.findall(r"inet (?:addr:)?(\d+\.\d+\.\d+\.\d+)", out):
            if ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    ips = [ip for ip in ips if not ip.startswith(("127.", "169.254."))]
    _IP_CACHE.update(t=time.time(), ips=ips)
    return ips


def server_urls():
    if PUBLIC_URL:
        return {"local": PUBLIC_URL, "lan": [PUBLIC_URL]}
    if IN_DOCKER:  # 容器裡看到的是 Docker 內部 IP，顯示出來反而會誤導
        return {"local": "", "lan": []}
    return {"local": f"http://localhost:{PORT_IN_USE}",
            "lan": [f"http://{ip}:{PORT_IN_USE}" for ip in lan_ips()]}


# ───────────────────────── HTTP ─────────────────────────
ROUTES = [
    ("GET", r"/api/info", api_info),
    ("GET", r"/api/dashboard", api_dashboard),
    ("GET", r"/api/dashboard/site/(\d+)", api_dashboard_site),
    ("GET", r"/api/sites", api_sites),
    ("POST", r"/api/sites", api_site_create),
    ("GET", r"/api/sites/(\d+)", api_site_get),
    ("PUT", r"/api/sites/(\d+)", api_site_update),
    ("POST", r"/api/sites/(\d+)/close", api_site_close),
    ("POST", r"/api/sites/(\d+)/delete", api_site_delete),
    ("POST", r"/api/sites/(\d+)/stages", api_stage_add),
    ("POST", r"/api/sites/(\d+)/stages/order", api_stage_order),
    ("POST", r"/api/sites/(\d+)/schedule", api_schedule),
    ("POST", r"/api/sites/(\d+)/materials", api_mat_add),
    ("POST", r"/api/sites/(\d+)/notes", api_note_add),
    ("POST", r"/api/sites/(\d+)/payments/recalc", api_pay_recalc),
    ("PUT", r"/api/stages/(\d+)", api_stage_update),
    ("POST", r"/api/stages/(\d+)/done", api_stage_done),
    ("POST", r"/api/stages/(\d+)/move", api_stage_move),
    ("DELETE", r"/api/stages/(\d+)", api_stage_delete),
    ("PUT", r"/api/materials/(\d+)", api_mat_update),
    ("DELETE", r"/api/materials/(\d+)", api_mat_delete),
    ("PUT", r"/api/payments/(\d+)", api_pay_update),
    ("DELETE", r"/api/notes/(\d+)", api_note_delete),
    ("GET", r"/api/logs", api_logs),
    ("GET", r"/api/auth", api_auth),
    ("POST", r"/api/login", api_login),
    ("POST", r"/api/logout", api_logout),
    ("POST", r"/api/settings/pin", api_change_pin),
    ("GET", r"/api/crews", api_crews),
    ("POST", r"/api/crews", api_crew_add),
    ("PUT", r"/api/crews/(\d+)", api_crew_update),
    ("DELETE", r"/api/crews/(\d+)", api_crew_delete),
]
# 不用密碼就能呼叫的 API（大螢幕用）；其他 API 和匯出都要先輸入編輯頁密碼
PUBLIC_API = {"/api/info", "/api/dashboard", "/api/auth", "/api/login", "/api/logout"}
PUBLIC_PREFIX = "/api/dashboard/"  # 大螢幕的工地詳情
STATIC_FILES = {
    "/": "index.html", "/index.html": "index.html", "/edit": "edit.html", "/edit.html": "edit.html",
    "/dashboard.js": "dashboard.js", "/dashboard.css": "dashboard.css",
    "/edit.js": "edit.js", "/edit.css": "edit.css", "/common.js": "common.js",
    "/calendar.js": "calendar.js", "/calendar.css": "calendar.css", "/favicon.svg": "favicon.svg",
}
MIME = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml"}


class Handler(BaseHTTPRequestHandler):
    server_version = "BeckWarRoom/1.0"

    def log_message(self, fmt, *args):
        pass  # 不洗版

    def send(self, code, data, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(data, (dict, list)):
            data = json.dumps(data, ensure_ascii=False).encode("utf-8")
        elif isinstance(data, str):
            data = data.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def token(self):
        c = SimpleCookie()
        try:
            c.load(self.headers.get("Cookie") or "")
        except Exception:  # noqa  壞掉的 cookie 當作沒登入
            return ""
        return c["wr_session"].value if "wr_session" in c else ""

    def handle_any(self, method):
        u = urlparse(self.path)
        path = u.path
        q = parse_qs(u.query)
        try:
            if (path.startswith("/api/") and path not in PUBLIC_API
                    and not path.startswith(PUBLIC_PREFIX) or path.startswith("/export/")) \
                    and not session_ok(self.token()):
                raise ApiError("請先輸入編輯頁密碼", 401)
            if method == "GET" and path in STATIC_FILES:
                fn = STATIC_FILES[path]
                with open(os.path.join(STATIC_DIR, fn), "rb") as fh:
                    return self.send(200, fh.read(), MIME[os.path.splitext(fn)[1]])
            if method == "GET" and path.startswith("/export/"):
                return self.handle_export(path[len("/export/"):])
            for meth, pattern, fn in ROUTES:
                if meth != method:
                    continue
                m = re.fullmatch(pattern, path)
                if not m:
                    continue
                body = {}
                if method in ("POST", "PUT", "DELETE"):
                    n = int(self.headers.get("Content-Length") or 0)
                    if n:
                        body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
                if not isinstance(body, dict):
                    raise ApiError("資料格式不對")
                body["_token"] = self.token()
                conn = db()
                try:
                    if method == "GET":
                        result = fn(conn, m, body, q)
                    else:
                        with WRITE_LOCK:
                            result = fn(conn, m, body, q)
                            conn.commit()
                finally:
                    conn.close()
                extra = None
                if isinstance(result, dict) and "_cookie" in result:
                    tok = result.pop("_cookie")
                    age = SESSION_HOURS * 3600 if tok else 0
                    extra = {"Set-Cookie": f"wr_session={tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}"}
                return self.send(200, result, extra=extra)
            self.send(404, {"error": "找不到這個頁面"})
        except ApiError as e:
            self.send(e.code, {"error": str(e)})
        except Exception as e:  # noqa
            import traceback
            traceback.print_exc()
            self.send(500, {"error": f"系統錯誤：{e}"})

    def handle_export(self, name):
        conn = db()
        try:
            if name == "all.zip":
                buf = io.BytesIO()
                with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                    for key in EXPORTS:
                        title, data = export_csv(conn, key)
                        z.writestr(f"{title}.csv", data)
                fname, data, ctype = f"工地戰情室匯出_{date.today().isoformat()}.zip", buf.getvalue(), "application/zip"
            else:
                key = name[:-4] if name.endswith(".csv") else name
                if key not in EXPORTS:
                    return self.send(404, {"error": "沒有這個匯出項目"})
                title, data = export_csv(conn, key)
                fname, ctype = f"{title}_{date.today().isoformat()}.csv", "text/csv; charset=utf-8"
        finally:
            conn.close()
        self.send(200, data, ctype, {
            "Content-Disposition": f"attachment; filename=\"export.{fname.rsplit('.', 1)[1]}\"; "
                                   f"filename*=UTF-8''{quote(fname)}"})

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")

    def do_PUT(self):
        self.handle_any("PUT")

    def do_DELETE(self):
        self.handle_any("DELETE")


def main():
    global PORT_IN_USE
    init_db()
    httpd = None
    for port in range(DEFAULT_PORT, DEFAULT_PORT + 20):
        try:
            httpd = ThreadingHTTPServer(("0.0.0.0", port), Handler)
            PORT_IN_USE = port
            break
        except OSError:
            continue
    if not httpd:
        print("找不到可用的連接埠，請把其他佔用的程式關掉再試一次。")
        sys.exit(1)
    threading.Thread(target=backup_loop, daemon=True).start()
    urls = server_urls()
    line = "═" * 56
    print(f"\n{line}\n  貝克室內裝修｜工地戰情室 已啟動\n{line}")
    if IN_DOCKER and not PUBLIC_URL:
        print(f"  （Docker 模式）請用「NAS 的 IP:對外 port」打開，例如 http://192.168.1.10:8090")
    elif urls["local"]:
        print(f"  這台電腦打開：     {urls['local']}")
    if IN_DOCKER and not PUBLIC_URL:
        pass
    elif urls["lan"]:
        for u in urls["lan"]:
            print(f"  同網路的電腦/手機：{u}")
            print(f"  編輯頁：           {u}/edit")
    else:
        print("  （找不到內網 IP，請確認這台電腦有連上公司 Wi-Fi 或網路線）")
    print(f"  資料庫：{DB_PATH}\n  備份：  {BACKUP_DIR}（每天 {BACKUP_HOUR:02d}:00，保留 {BACKUP_KEEP_DAYS} 天）")
    with db() as conn:
        if get_setting(conn, "pin_default") == "1":
            print(f"  ⚠ 編輯頁密碼還是預設的 {DEFAULT_PIN}，請登入編輯頁後到「⚙ 設定」修改")
    print(f"{line}\n  要關閉：直接關掉這個視窗，或按 Ctrl + C\n{line}\n")
    if "--no-browser" not in sys.argv and urls["local"]:
        threading.Timer(1.0, lambda: webbrowser.open(urls["local"])).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已關閉工地戰情室。")


if __name__ == "__main__":
    main()
